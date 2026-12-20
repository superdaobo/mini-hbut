// SPDX-License-Identifier: GPL-3.0-or-later
// Portions of this module are ported from AneryCoft/course_helper (GPL-3.0-or-later).
// Upstream: https://github.com/AneryCoft/course_helper

//! 二维码图像解码模块。
//!
//! 从图像字节或 `DynamicImage` 中解码 QR 码内容。
//! 严禁网络 IO（无 reqwest）与磁盘 IO（无 std::fs）。

use super::errors::CheckinErrorCode;

/// 从图像字节中解码 QR 码内容，返回解码后的 URL 字符串。
///
/// - 不发起任何网络请求
/// - 不进行任何磁盘读写
/// - 无 QR 码 / 损坏图像 / 非图像字节 → `BadRequest`
pub fn decode_qr_image(bytes: &[u8], _mime: &str) -> Result<String, CheckinErrorCode> {
    let img = image::load_from_memory(bytes).map_err(|_| CheckinErrorCode::BadRequest)?;

    decode_from_dynamic_image(&img)
}

/// 放大重试的原图尺寸上限（长边像素）：手机拍的原图本身够大，再放大只会白白占内存。
const UPSCALE_RETRY_MAX_SIDE: u32 = 1500;

/// 从 `DynamicImage` 中解码 QR 码（供 screen_capture 模块使用）。
///
/// 先按原图识别；识别不到时，再按 2 倍、3 倍最近邻放大后重试。
/// 原因：网页 / 屏幕截图里每个模块只有 4–6 像素，而且常被浏览器按非整数倍缩放，rqrr 会连一个定位图案都找不到。
/// goal-20 T09 实测：900×586 的测试网页截图原图 0 个 grid，放大 2 倍后 1 个 grid 并解码成功。
/// 每个检测到的 grid 都会尝试解码，不只取第一个，避免误检的类定位图案挡住真正的二维码。
pub fn decode_from_dynamic_image(img: &image::DynamicImage) -> Result<String, CheckinErrorCode> {
    if let Some(content) = decode_luma(img.to_luma8()) {
        return Ok(content);
    }
    if img.width().max(img.height()) <= UPSCALE_RETRY_MAX_SIDE {
        // rqrr 会原地二值化首轮输入。重试以同一份原始灰度为准，避免每个倍率重复转换。
        let gray = img.to_luma8();
        for scale in [2u32, 3] {
            let upscaled = image::imageops::resize(
                &gray,
                img.width() * scale,
                img.height() * scale,
                image::imageops::FilterType::Nearest,
            );
            if let Some(content) = decode_luma(upscaled) {
                return Ok(content);
            }
        }
    }
    Err(CheckinErrorCode::BadRequest)
}

/// 在一张灰度图里找二维码：依次尝试每个检测到的 grid，返回第一个非空内容。
fn decode_luma(luma: image::GrayImage) -> Option<String> {
    let mut prepared = rqrr::PreparedImage::prepare(luma);
    prepared
        .detect_grids()
        .iter()
        .filter_map(|grid| grid.decode().ok())
        .map(|(_, content)| content)
        .find(|content| !content.is_empty())
}

#[cfg(test)]
mod unit {
    use super::*;

    /// 辅助函数：使用 qrcode crate 生成包含指定内容的 QR 码 PNG 字节。
    fn generate_qr_png(content: &str) -> Vec<u8> {
        use image::{DynamicImage, Luma};
        use qrcode::QrCode;
        use std::io::Cursor;

        let code = QrCode::new(content.as_bytes()).unwrap();
        let img = code
            .render::<Luma<u8>>()
            .quiet_zone(true)
            .min_dimensions(200, 200)
            .build();

        let dynamic = DynamicImage::ImageLuma8(img);
        let mut buf = Cursor::new(Vec::new());
        dynamic.write_to(&mut buf, image::ImageFormat::Png).unwrap();
        buf.into_inner()
    }

    #[test]
    fn decode_valid_qr() {
        let url = "https://mobilelearn.chaoxing.com/widget/sign?id=12345&enc=ABCDEF";
        let png_bytes = generate_qr_png(url);

        let result = decode_qr_image(&png_bytes, "image/png");
        assert_eq!(result.unwrap(), url);
    }

    #[test]
    fn camera_and_gallery_formats_still_decode_locally() {
        use image::ImageFormat::{Bmp, Gif, Jpeg, Tiff, WebP};

        let payload = "https://example.test/qr";
        let qr = image::load_from_memory(&generate_qr_png(payload))
            .expect("样本二维码")
            .to_rgb8();
        for format in [Jpeg, WebP, Gif, Bmp, Tiff] {
            let mut buf = std::io::Cursor::new(Vec::new());
            qr.write_to(&mut buf, format).expect("编码选图样本");
            let decoded = decode_qr_image(buf.get_ref(), format.to_mime_type());
            assert_eq!(decoded.as_deref(), Ok(payload), "{format:?}");
        }
    }

    #[test]
    fn decode_no_qr_in_image() {
        // 生成一张纯白 PNG（无 QR 码）
        let img = image::DynamicImage::ImageLuma8(image::GrayImage::from_pixel(
            100,
            100,
            image::Luma([255u8]),
        ));
        let mut buf = std::io::Cursor::new(Vec::new());
        img.write_to(&mut buf, image::ImageFormat::Png).unwrap();
        let png_bytes = buf.into_inner();

        let result = decode_qr_image(&png_bytes, "image/png");
        assert_eq!(result.unwrap_err(), CheckinErrorCode::BadRequest);
    }

    #[test]
    fn decode_corrupted_bytes() {
        let garbage = vec![0u8, 1, 2, 3, 4, 5, 6, 7, 8, 9];
        let result = decode_qr_image(&garbage, "image/png");
        assert_eq!(result.unwrap_err(), CheckinErrorCode::BadRequest);
    }

    #[test]
    fn decode_from_dynamic_image_works() {
        let url = "https://example.com/test?param=value";
        let code = qrcode::QrCode::new(url.as_bytes()).unwrap();
        let img = code
            .render::<image::Luma<u8>>()
            .quiet_zone(true)
            .min_dimensions(200, 200)
            .build();
        let dynamic = image::DynamicImage::ImageLuma8(img);

        let result = decode_from_dynamic_image(&dynamic);
        assert_eq!(result.unwrap(), url);
    }

    /// 深色页面里白色卡片上的二维码（模块约 5.4 像素，最近邻缩放）：原图即可识别，锁定「不会误伤正常截图」。
    fn screenshot_like(content: &str) -> image::DynamicImage {
        let code = qrcode::QrCode::new(content.as_bytes()).unwrap();
        let modules = code
            .render::<image::Luma<u8>>()
            .quiet_zone(true)
            .module_dimensions(1, 1)
            .build();
        let side = (modules.width() as f32 * 5.4).round() as u32;
        let scaled =
            image::imageops::resize(&modules, side, side, image::imageops::FilterType::Nearest);
        let mut page = image::GrayImage::from_pixel(900, 586, image::Luma([18u8]));
        let card = image::GrayImage::from_pixel(side + 24, side + 24, image::Luma([255u8]));
        image::imageops::overlay(&mut page, &card, 300, 140);
        image::imageops::overlay(&mut page, &scaled, 312, 152);
        image::DynamicImage::ImageLuma8(page)
    }

    #[test]
    fn decode_qr_card_on_dark_page() {
        let link = "minihbut://school-login?request_id=slr_AAAAAAAAAAAAAAAAAAAAAA&code=BBBBBBBBBBBBBBBBBBBBBB";
        let img = screenshot_like(link);
        assert_eq!(decode_from_dynamic_image(&img).unwrap(), link);
        let mut buf = std::io::Cursor::new(Vec::new());
        img.write_to(&mut buf, image::ImageFormat::Png).unwrap();
        assert_eq!(
            decode_qr_image(&buf.into_inner(), "image/png").unwrap(),
            link
        );
    }

    #[test]
    fn decode_real_browser_screenshot_of_the_demo_page() {
        // goal-20 T09 实测回归：Edge 里截的测试网页（本机临时服务，请求号只在本机有效）。
        // 原图 rqrr 找不到任何 grid，必须靠放大重试才能识别。
        let png = include_bytes!("testdata/browser_screenshot_school_login_qr.png");
        let img = image::load_from_memory(png).unwrap();
        assert!(
            decode_luma(img.to_luma8()).is_none(),
            "原图本身就能识别时，本用例不再覆盖放大路径"
        );
        let content = decode_qr_image(png, "image/png").unwrap();
        assert!(
            content.starts_with("minihbut://school-login?request_id=slr_")
                && content.contains("&code="),
            "{content}"
        );
    }
    #[test]
    fn huge_images_are_not_upscaled() {
        // 超过上限的大图不做放大重试：没有二维码就直接失败，不会分配 9 倍内存
        let blank = image::DynamicImage::ImageLuma8(image::GrayImage::from_pixel(
            UPSCALE_RETRY_MAX_SIDE + 1,
            10,
            image::Luma([255u8]),
        ));
        assert_eq!(
            decode_from_dynamic_image(&blank).unwrap_err(),
            CheckinErrorCode::BadRequest
        );
    }

    #[test]
    fn decode_stability() {
        // 相同输入两次调用结果一致
        let url = "https://mobilelearn.chaoxing.com/sign?enc=XYZ123";
        let png_bytes = generate_qr_png(url);

        let r1 = decode_qr_image(&png_bytes, "image/png").unwrap();
        let r2 = decode_qr_image(&png_bytes, "image/png").unwrap();
        assert_eq!(r1, r2);
    }
}
