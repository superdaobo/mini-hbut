@import UIKit;
@import AVFoundation;
@import PhotosUI;
@import Vision;

// 状态与 qr_scan.rs 保持一致。只有识别成功才跨桥传递码内容。
typedef NS_ENUM(int32_t, HBScanStatus) {
    HBScanCancel = 0, HBScanOK = 1, HBScanDenied = 2, HBScanMore = 3, HBScanNotFound = 4, HBScanUnavailable = 5
};
typedef void (*HBScanCallback)(void *, int32_t, const uint8_t *, size_t);

static NSArray<AVMetadataObjectType> *HBDesiredSymbologies(void) {
    // 按系统实际支持列表过滤，保证 iOS 15+ 不会因未知枚举崩溃。
    NSMutableArray<AVMetadataObjectType> *types = [NSMutableArray arrayWithArray:@[
        AVMetadataObjectTypeQRCode,
        AVMetadataObjectTypeEAN13Code, AVMetadataObjectTypeEAN8Code, AVMetadataObjectTypeUPCECode,
        AVMetadataObjectTypeCode128Code, AVMetadataObjectTypeCode39Code, AVMetadataObjectTypeCode39Mod43Code,
        AVMetadataObjectTypeCode93Code, AVMetadataObjectTypeITF14Code, AVMetadataObjectTypePDF417Code,
        AVMetadataObjectTypeAztecCode, AVMetadataObjectTypeDataMatrixCode, AVMetadataObjectTypeInterleaved2of5Code
    ]];
    if (@available(iOS 16.0, *)) {
        [types addObject:AVMetadataObjectTypeMicroQRCode];
        [types addObject:AVMetadataObjectTypeMicroPDF417Code];
    }
    return types;
}

@interface HBQrScanner : UIViewController <AVCaptureMetadataOutputObjectsDelegate, PHPickerViewControllerDelegate>
@property(nonatomic, copy) void (^completion)(HBScanStatus, NSData *);
@property(nonatomic, assign) BOOL albumOnly;
@property(nonatomic, strong) AVCaptureSession *capture;
@property(nonatomic, strong) AVCaptureVideoPreviewLayer *preview;
@property(nonatomic, strong) dispatch_queue_t captureQueue;
@property(nonatomic, strong) UILabel *hint;
@property(nonatomic, strong) UIView *guide;
@property(nonatomic, strong) NSMutableArray<UIButton *> *targets;
@property(nonatomic, copy) NSArray<NSString *> *values;
@property(nonatomic) BOOL choosing;
@property(nonatomic) BOOL cameraStarting;
@property(nonatomic) BOOL finishing;
@property(nonatomic) BOOL pickerOpen;
@end

@implementation HBQrScanner

- (UIButton *)action:(NSString *)title selector:(SEL)selector {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    [button setTitle:title forState:UIControlStateNormal];
    [button setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:16 weight:UIFontWeightSemibold];
    button.backgroundColor = [UIColor colorWithWhite:0 alpha:0.62];
    button.layer.cornerRadius = 22;
    button.translatesAutoresizingMaskIntoConstraints = NO;
    [button.heightAnchor constraintEqualToConstant:44].active = YES;
    [button addTarget:self action:selector forControlEvents:UIControlEventTouchUpInside];
    [self.view addSubview:button];
    return button;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.blackColor;
    self.captureQueue = dispatch_queue_create("com.hbut.mini.qr.capture", DISPATCH_QUEUE_SERIAL);
    self.targets = [NSMutableArray array];

    if (!self.albumOnly) {
        self.capture = [AVCaptureSession new];
        self.preview = [AVCaptureVideoPreviewLayer layerWithSession:self.capture];
        self.preview.videoGravity = AVLayerVideoGravityResizeAspectFill;
        [self.view.layer insertSublayer:self.preview atIndex:0];
    }

    // 边框只提供视觉引导，不把解码区域限制在框内。
    self.guide = [UIView new];
    self.guide.userInteractionEnabled = NO;
    self.guide.layer.borderWidth = 1.5;
    self.guide.layer.borderColor = [UIColor colorWithWhite:1 alpha:0.76].CGColor;
    self.guide.layer.cornerRadius = 24;
    self.guide.hidden = self.albumOnly;
    [self.view addSubview:self.guide];

    self.hint = [UILabel new];
    self.hint.text = self.albumOnly ? @"正在打开相册…" : @"对准二维码即可识别，无需拍照";
    self.hint.textColor = UIColor.whiteColor;
    self.hint.font = [UIFont systemFontOfSize:15 weight:UIFontWeightMedium];
    self.hint.backgroundColor = [UIColor colorWithWhite:0 alpha:0.62];
    self.hint.textAlignment = NSTextAlignmentCenter;
    self.hint.layer.cornerRadius = 17;
    self.hint.clipsToBounds = YES;
    self.hint.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view addSubview:self.hint];

    UIButton *close = [self action:@"关闭" selector:@selector(cancelScan)];
    UIButton *album = [self action:@"相册" selector:@selector(presentAlbumFromButton)];
    UIButton *more = [self action:self.albumOnly ? @"返回" : @"粘贴链接" selector:@selector(moreOptions)];
    album.layer.borderColor = [UIColor colorWithWhite:1 alpha:0.35].CGColor;
    album.layer.borderWidth = 1;
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [close.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:16],
        [close.topAnchor constraintEqualToAnchor:safe.topAnchor constant:10],
        [close.widthAnchor constraintEqualToConstant:68],
        [more.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-16],
        [more.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-16],
        [more.widthAnchor constraintEqualToConstant:96],
        [album.widthAnchor constraintEqualToConstant:72],
        [album.centerYAnchor constraintEqualToAnchor:more.centerYAnchor],
        [album.centerXAnchor constraintEqualToAnchor:safe.centerXAnchor],
        [album.leadingAnchor constraintGreaterThanOrEqualToAnchor:close.trailingAnchor constant:8],
        [album.trailingAnchor constraintLessThanOrEqualToAnchor:more.leadingAnchor constant:-8],
        [self.hint.bottomAnchor constraintEqualToAnchor:more.topAnchor constant:-16],
        [self.hint.centerXAnchor constraintEqualToAnchor:safe.centerXAnchor],
        [self.hint.widthAnchor constraintEqualToConstant:268],
        [self.hint.heightAnchor constraintEqualToConstant:34]
    ]];

    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(background:) name:UIApplicationDidEnterBackgroundNotification object:nil];
    [center addObserver:self selector:@selector(failed:) name:AVCaptureSessionRuntimeErrorNotification object:self.capture];
    [center addObserver:self selector:@selector(failed:) name:AVCaptureSessionWasInterruptedNotification object:self.capture];
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    if (!self.preview) return;
    CGRect bounds = self.view.bounds;
    self.preview.frame = bounds;
    CGFloat side = MIN(bounds.size.width, bounds.size.height) * 0.63;
    self.guide.bounds = CGRectMake(0, 0, side, side);
    self.guide.center = CGPointMake(CGRectGetMidX(bounds), bounds.size.height * 0.46);
    AVCaptureConnection *connection = self.preview.connection;
    if (connection.isVideoOrientationSupported) {
        switch (self.view.window.windowScene.interfaceOrientation) {
            case UIInterfaceOrientationLandscapeLeft: connection.videoOrientation = AVCaptureVideoOrientationLandscapeLeft; break;
            case UIInterfaceOrientationLandscapeRight: connection.videoOrientation = AVCaptureVideoOrientationLandscapeRight; break;
            case UIInterfaceOrientationPortraitUpsideDown: connection.videoOrientation = AVCaptureVideoOrientationPortraitUpsideDown; break;
            default: connection.videoOrientation = AVCaptureVideoOrientationPortrait; break;
        }
    }
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (self.finishing) return;
    if (self.albumOnly) {
        if (!self.pickerOpen) [self presentAlbumPicker];
        return;
    }
    if (!self.cameraStarting) {
        AVAuthorizationStatus permission = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
        if (permission == AVAuthorizationStatusAuthorized) {
            [self startCamera];
        } else if (permission == AVAuthorizationStatusNotDetermined) {
            self.cameraStarting = YES;
            __weak HBQrScanner *weakSelf = self;
            [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL granted) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (granted) [weakSelf startCamera];
                    else [weakSelf finish:HBScanDenied text:nil];
                });
            }];
        } else {
            [self finish:HBScanDenied text:nil];
        }
    }
}

- (void)viewWillDisappear:(BOOL)animated {
    [super viewWillDisappear:animated];
    // 非由本页主动 present 相册导致的消失（如系统手势或宿主销毁）必须收尾并停止相机。
    if (!self.finishing && !self.pickerOpen && self.isBeingDismissed) {
        [self finish:HBScanCancel text:nil];
    }
}

- (void)startCamera {
    if (self.finishing || !self.view.window || self.cameraStarting && self.capture.isRunning) return;
    self.cameraStarting = YES;
    AVCaptureSession *session = self.capture;
    __weak HBQrScanner *weakSelf = self;
    // 启停和配置严格串行，避免阻塞主线程。识别回调回到主线程处理选择和退出。
    dispatch_async(self.captureQueue, ^{
        HBQrScanner *strongSelf = weakSelf;
        if (!strongSelf || strongSelf.finishing) return;
        AVCaptureDevice *camera = [AVCaptureDevice defaultDeviceWithDeviceType:AVCaptureDeviceTypeBuiltInWideAngleCamera
                                                                     mediaType:AVMediaTypeVideo position:AVCaptureDevicePositionBack];
        NSError *inputError = nil;
        AVCaptureDeviceInput *input = camera ? [AVCaptureDeviceInput deviceInputWithDevice:camera error:&inputError] : nil;
        AVCaptureMetadataOutput *output = [AVCaptureMetadataOutput new];
        if (!input || ![session canAddInput:input]) {
            dispatch_async(dispatch_get_main_queue(), ^{ [strongSelf finish:HBScanUnavailable text:nil]; });
            return;
        }
        [session addInput:input];
        if (![session canAddOutput:output]) {
            dispatch_async(dispatch_get_main_queue(), ^{ [strongSelf finish:HBScanUnavailable text:nil]; });
            return;
        }
        [session addOutput:output];
        NSMutableArray *supported = [NSMutableArray array];
        for (AVMetadataObjectType kind in HBDesiredSymbologies()) {
            if ([output.availableMetadataObjectTypes containsObject:kind]) [supported addObject:kind];
        }
        if (![supported containsObject:AVMetadataObjectTypeQRCode] || !supported.count) {
            dispatch_async(dispatch_get_main_queue(), ^{ [strongSelf finish:HBScanUnavailable text:nil]; });
            return;
        }
        [output setMetadataObjectsDelegate:strongSelf queue:dispatch_get_main_queue()];
        output.metadataObjectTypes = supported;
        // 默认即全画面，显式写出防止后续改动误收窄。
        output.rectOfInterest = CGRectMake(0, 0, 1, 1);
        [session startRunning];
        dispatch_async(dispatch_get_main_queue(), ^{ [strongSelf.viewIfLoaded setNeedsLayout]; });
    });
}

- (void)captureOutput:(AVCaptureOutput *)output didOutputMetadataObjects:(NSArray<__kindof AVMetadataObject *> *)objects
       fromConnection:(AVCaptureConnection *)connection {
    if (self.finishing || self.pickerOpen || !self.view.window ||
        UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return;
    for (UIButton *button in self.targets) if (button.tracking) return;
    NSMutableArray<NSString *> *values = [NSMutableArray array];
    NSMutableArray<NSValue *> *points = [NSMutableArray array];
    for (AVMetadataMachineReadableCodeObject *item in objects) {
        if (![item isKindOfClass:AVMetadataMachineReadableCodeObject.class] || !item.stringValue.length) continue;
        if (item.stringValue.length > 16384) continue;
        AVMetadataObject *visible = [self.preview transformedMetadataObjectForMetadataObject:item];
        if (!visible) continue;
        CGPoint point = CGPointMake(CGRectGetMidX(visible.bounds), CGRectGetMidY(visible.bounds));
        if (!CGRectContainsPoint(self.view.bounds, point) || [values containsObject:item.stringValue]) continue;
        [values addObject:item.stringValue];
        [points addObject:[NSValue valueWithCGPoint:point]];
    }
    if (!self.choosing && values.count == 1) {
        [self finish:HBScanOK text:values.firstObject];
        return;
    }
    if (!self.choosing && values.count == 0) return;
    // 多码一旦出现就要求点选，防止抖动导致只剩一个码时自动打开错误结果。
    self.choosing = YES;
    self.hint.text = values.count ? @"请轻点要识别的码" : @"未找到可识别的码";
    self.guide.hidden = YES;
    self.values = values;
    for (UIButton *button in self.targets) [button removeFromSuperview];
    [self.targets removeAllObjects];
    for (NSUInteger i = 0; i < values.count && i < 12; i++) {
        UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
        button.frame = CGRectMake(0, 0, 48, 48);
        button.layer.cornerRadius = 24;
        button.backgroundColor = UIColor.systemBlueColor;
        [button setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
        [button setTitle:[NSString stringWithFormat:@"%lu", (unsigned long)(i + 1)] forState:UIControlStateNormal];
        button.accessibilityLabel = @"选择此二维码";
        button.tag = i;
        [button addTarget:self action:@selector(selectCode:) forControlEvents:UIControlEventTouchUpInside];
        [self.view insertSubview:button aboveSubview:self.guide];
        [self.targets addObject:button];
        button.center = points[i].CGPointValue;
    }
}

- (void)selectCode:(UIButton *)sender {
    NSUInteger index = (NSUInteger)sender.tag;
    if (index < self.values.count) [self finish:HBScanOK text:self.values[index]];
}

- (void)resetChoosing {
    self.choosing = NO;
    self.values = nil;
    for (UIButton *button in self.targets) [button removeFromSuperview];
    [self.targets removeAllObjects];
    self.guide.hidden = self.albumOnly;
    self.hint.text = self.albumOnly ? @"正在打开相册…" : @"对准二维码即可识别，无需拍照";
}

- (void)presentAlbumPicker {
    if (self.finishing || self.pickerOpen) return;
    self.pickerOpen = YES;
    PHPickerConfiguration *config = [[PHPickerConfiguration alloc] init];
    config.selectionLimit = 1;
    config.filter = PHPickerFilter.imagesFilter;
    PHPickerViewController *picker = [[PHPickerViewController alloc] initWithConfiguration:config];
    picker.delegate = self;
    __weak HBQrScanner *weakSelf = self;
    picker.modalPresentationStyle = UIModalPresentationFullScreen;
    [self presentViewController:picker animated:YES completion:^{
        // 相册打开期间暂停相机采集，节省电量并避免后台误识别。
        AVCaptureSession *session = weakSelf.capture;
        dispatch_queue_t q = weakSelf.captureQueue;
        if (session && q) dispatch_async(q, ^{ [session stopRunning]; });
    }];
}

- (void)picker:(PHPickerViewController *)picker didFinishPicking:(NSArray<PHPickerResult *> *)results {
    __weak HBQrScanner *weakSelf = self;
    [picker dismissViewControllerAnimated:YES completion:^{
        HBQrScanner *self_ = weakSelf;
        if (!self_ || self_.finishing) return;
        self_.pickerOpen = NO;
        PHPickerResult *first = results.firstObject;
        if (!first) {
            if (self_.albumOnly) { [self_ finish:HBScanCancel text:nil]; return; }
            [self_ resumeCameraAfterPicker];
            return;
        }
        NSItemProvider *provider = first.itemProvider;
        if (![provider canLoadObjectOfClass:UIImage.class]) {
            [self_ handleAlbumMiss];
            return;
        }
        self_.hint.text = @"正在识别图片…";
        [provider loadObjectOfClass:UIImage.class completionHandler:^(id<NSItemProviderReading> object, NSError *error) {
            UIImage *image = [object isKindOfClass:UIImage.class] ? (UIImage *)object : nil;
            // Vision 要求 CGImage；若图片只有 CIImage 后备，先转 CGImage。
            CGImageRef cgImage = image.CGImage;
            CIImage *ciImage = image.CIImage;
            CIContext *ciContext = nil;
            if (!cgImage && ciImage) {
                ciContext = [CIContext context];
                cgImage = [ciContext createCGImage:ciImage fromRect:ciImage.extent];
            }
            NSString *found = nil;
            BOOL ownsCGImage = (!image.CGImage && cgImage != NULL);
            if (cgImage) {
                VNDetectBarcodesRequest *request = [VNDetectBarcodesRequest new];
                NSMutableArray<VNBarcodeSymbology> *symbologies = [NSMutableArray arrayWithArray:@[
                    VNBarcodeSymbologyQR, VNBarcodeSymbologyEAN13, VNBarcodeSymbologyEAN8, VNBarcodeSymbologyUPCE,
                    VNBarcodeSymbologyCode128, VNBarcodeSymbologyCode39, VNBarcodeSymbologyCode93,
                    VNBarcodeSymbologyPDF417, VNBarcodeSymbologyAztec, VNBarcodeSymbologyDataMatrix, VNBarcodeSymbologyITF14
                ]];
                if (@available(iOS 16.0, *)) {
                    [symbologies addObject:VNBarcodeSymbologyMicroQR];
                    [symbologies addObject:VNBarcodeSymbologyMicroPDF417];
                }
                request.symbologies = symbologies;
                VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCGImage:cgImage options:@{}];
                if ([handler performRequests:@[request] error:nil]) {
                    for (VNBarcodeObservation *obs in request.results) {
                        NSString *payload = obs.payloadStringValue;
                        if (payload.length && payload.length <= 16384) { found = payload; break; }
                    }
                }
            }
            if (ownsCGImage && cgImage) CGImageRelease(cgImage);
            NSString *resultCopy = [found copy];
            dispatch_async(dispatch_get_main_queue(), ^{
                if (self_.finishing) return;
                if (resultCopy) {
                    [self_ finish:HBScanOK text:resultCopy];
                } else {
                    [self_ handleAlbumMiss];
                }
            });
        }];
    }];
}

- (void)handleAlbumMiss {
    if (self.albumOnly) {
        [self finish:HBScanNotFound text:nil];
        return;
    }
    [self resumeCameraAfterPicker];
    self.hint.text = @"这张图片里没有识别到二维码，可重试或对准镜头";
}

- (void)resumeCameraAfterPicker {
    if (self.finishing) return;
    [self resetChoosing];
    AVCaptureSession *session = self.capture;
    if (session) dispatch_async(self.captureQueue, ^{
        if (!self.finishing && !self.pickerOpen && session.isRunning == NO) [session startRunning];
    });
}

- (void)presentAlbumFromButton {
    if (self.finishing || self.pickerOpen || self.albumOnly) return;
    [self presentAlbumPicker];
}

- (void)moreOptions { [self finish:HBScanMore text:nil]; }
- (void)cancelScan { [self finish:HBScanCancel text:nil]; }
- (void)background:(NSNotification *)note { [self finish:HBScanCancel text:nil]; }
- (void)failed:(NSNotification *)note {
    if (self.pickerOpen) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        [self finish:HBScanUnavailable text:nil];
    });
}

- (void)stopCapture {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    AVCaptureSession *session = self.capture;
    dispatch_queue_t q = self.captureQueue;
    if (session && q) dispatch_async(q, ^{ [session stopRunning]; });
}

- (void)finish:(HBScanStatus)status text:(NSString *)text {
    if (self.finishing) return;
    self.finishing = YES;
    self.pickerOpen = NO;
    [self stopCapture];
    void (^callback)(HBScanStatus, NSData *) = self.completion;
    self.completion = nil;
    self.values = nil;
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    __block void (^onceCallback)(void) = ^{
        if (callback) callback(status, data);
    };
    [self dismissViewControllerAnimated:NO completion:onceCallback];
}

- (void)dealloc {
    if (_completion) {
        [self stopCapture];
        _completion(HBScanCancel, nil);
        _completion = nil;
    }
}
@end

void hbut_scan_qr(void *controller, bool album_only, void *context, HBScanCallback callback) {
    UIViewController *host = (__bridge UIViewController *)controller;
    if (![NSThread isMainThread]) {
        callback(context, HBScanUnavailable, NULL, 0);
        return;
    }
    NSString *usage = [NSBundle.mainBundle objectForInfoDictionaryKey:@"NSCameraUsageDescription"];
    if (!host.viewIfLoaded.window || host.presentedViewController || host.isBeingDismissed ||
        (!album_only && !usage.length)) {
        callback(context, HBScanUnavailable, NULL, 0);
        return;
    }
    HBQrScanner *scanner = [HBQrScanner new];
    scanner.albumOnly = album_only;
    scanner.modalPresentationStyle = UIModalPresentationFullScreen;
    __block void (^done)(HBScanStatus, NSData *) = ^(HBScanStatus status, NSData *data) {
        callback(context, status, data.bytes, data.length);
    };
    scanner.completion = done;
    [host presentViewController:scanner animated:NO completion:nil];
}

// 超时兜底：关闭当前仍在展示的扫码页，dealloc 会归还取消回调。
void hbut_cancel_qr(void *controller) {
    UIViewController *host = (__bridge UIViewController *)controller;
    dispatch_async(dispatch_get_main_queue(), ^{
        UIViewController *presented = host.presentedViewController;
        while (presented) {
            if ([presented isKindOfClass:HBQrScanner.class]) {
                [(HBQrScanner *)presented finish:HBScanCancel text:nil];
                return;
            }
            presented = presented.presentedViewController;
        }
    });
}
