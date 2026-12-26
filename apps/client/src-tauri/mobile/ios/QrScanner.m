@import UIKit;
@import AVFoundation;

// 状态与 qr_scan.rs 保持一致。只有扫描成功才跨桥传递二维码内容。
typedef NS_ENUM(int32_t, HBScanStatus) {
    HBScanCancel = 0, HBScanOK = 1, HBScanDenied = 2, HBScanMore = 3, HBScanUnavailable = 4
};
typedef void (*HBScanCallback)(void *, int32_t, const uint8_t *, size_t);

@interface HBQrScanner : UIViewController <AVCaptureMetadataOutputObjectsDelegate>
@property(nonatomic, copy) void (^completion)(HBScanStatus, NSData *);
@property(nonatomic, strong) AVCaptureSession *capture;
@property(nonatomic, strong) AVCaptureVideoPreviewLayer *preview;
@property(nonatomic, strong) dispatch_queue_t captureQueue;
@property(nonatomic, strong) UILabel *hint;
@property(nonatomic, strong) UIView *guide;
@property(nonatomic, strong) NSMutableArray<UIButton *> *targets;
@property(nonatomic, copy) NSArray<NSString *> *values;
@property(nonatomic) BOOL choosing;
@property(nonatomic) BOOL started;
@property(nonatomic) BOOL finishing;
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
    self.capture = [AVCaptureSession new];
    self.preview = [AVCaptureVideoPreviewLayer layerWithSession:self.capture];
    self.preview.videoGravity = AVLayerVideoGravityResizeAspectFill;
    [self.view.layer insertSublayer:self.preview atIndex:0];
    self.targets = [NSMutableArray array];

    // 边框只提供视觉引导，不把解码区域限制在框内。
    self.guide = [UIView new];
    self.guide.userInteractionEnabled = NO;
    self.guide.layer.borderWidth = 1.5;
    self.guide.layer.borderColor = [UIColor colorWithWhite:1 alpha:0.76].CGColor;
    self.guide.layer.cornerRadius = 24;
    [self.view addSubview:self.guide];

    self.hint = [UILabel new];
    self.hint.text = @"对准二维码即可识别，无需拍照";
    self.hint.textColor = UIColor.whiteColor;
    self.hint.font = [UIFont systemFontOfSize:15 weight:UIFontWeightMedium];
    self.hint.backgroundColor = [UIColor colorWithWhite:0 alpha:0.62];
    self.hint.textAlignment = NSTextAlignmentCenter;
    self.hint.layer.cornerRadius = 17;
    self.hint.clipsToBounds = YES;
    self.hint.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view addSubview:self.hint];
    UIButton *close = [self action:@"关闭" selector:@selector(cancelScan)];
    UIButton *more = [self action:@"相册或粘贴链接" selector:@selector(moreOptions)];
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [close.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:16],
        [close.topAnchor constraintEqualToAnchor:safe.topAnchor constant:10],
        [close.widthAnchor constraintEqualToConstant:76],
        [more.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-16],
        [more.centerXAnchor constraintEqualToAnchor:safe.centerXAnchor],
        [more.widthAnchor constraintEqualToConstant:174],
        [self.hint.bottomAnchor constraintEqualToAnchor:more.topAnchor constant:-16],
        [self.hint.centerXAnchor constraintEqualToAnchor:safe.centerXAnchor],
        [self.hint.widthAnchor constraintEqualToConstant:254],
        [self.hint.heightAnchor constraintEqualToConstant:34]
    ]];
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(background:) name:UIApplicationDidEnterBackgroundNotification object:nil];
    [center addObserver:self selector:@selector(failed:) name:AVCaptureSessionRuntimeErrorNotification object:self.capture];
    [center addObserver:self selector:@selector(failed:) name:AVCaptureSessionWasInterruptedNotification object:self.capture];
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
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
    if (self.started || self.finishing) return;
    self.started = YES;
    AVAuthorizationStatus permission = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
    if (permission == AVAuthorizationStatusAuthorized) {
        [self startCamera];
    } else if (permission == AVAuthorizationStatusNotDetermined) {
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

- (void)startCamera {
    if (self.finishing) return;
    if (!self.view.window) { [self cancelScan]; return; }
    AVCaptureSession *session = self.capture;
    __weak HBQrScanner *weakSelf = self;
    // 启停和配置严格串行，避免占用主线程。识别回调回到主线程处理选择和退出。
    dispatch_async(self.captureQueue, ^{
        AVCaptureDevice *camera = [AVCaptureDevice defaultDeviceWithDeviceType:AVCaptureDeviceTypeBuiltInWideAngleCamera
                                                                     mediaType:AVMediaTypeVideo position:AVCaptureDevicePositionBack];
        AVCaptureDeviceInput *input = camera ? [AVCaptureDeviceInput deviceInputWithDevice:camera error:NULL] : nil;
        AVCaptureMetadataOutput *output = [AVCaptureMetadataOutput new];
        if (!input || ![session canAddInput:input]) { [weakSelf failed:nil]; return; }
        [session addInput:input];
        if (![session canAddOutput:output]) { [weakSelf failed:nil]; return; }
        [session addOutput:output];
        if (![output.availableMetadataObjectTypes containsObject:AVMetadataObjectTypeQRCode]) {
            [weakSelf failed:nil];
            return;
        }
        [output setMetadataObjectsDelegate:weakSelf queue:dispatch_get_main_queue()];
        output.metadataObjectTypes = @[AVMetadataObjectTypeQRCode];
        output.rectOfInterest = CGRectMake(0, 0, 1, 1);
        [session startRunning];
        dispatch_async(dispatch_get_main_queue(), ^{ [weakSelf.viewIfLoaded setNeedsLayout]; });
    });
}

- (void)captureOutput:(AVCaptureOutput *)output didOutputMetadataObjects:(NSArray<__kindof AVMetadataObject *> *)objects
       fromConnection:(AVCaptureConnection *)connection {
    if (self.finishing || !self.view.window || UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return;
    // 按下至松手期间保持按钮和内容一致，避免回调顺序变化导致错选。
    for (UIButton *button in self.targets) if (button.tracking) return;
    NSMutableArray<NSString *> *values = [NSMutableArray array];
    NSMutableArray<NSValue *> *points = [NSMutableArray array];
    for (AVMetadataMachineReadableCodeObject *item in objects) {
        if (![item isKindOfClass:AVMetadataMachineReadableCodeObject.class] || !item.stringValue.length) continue;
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
    self.hint.text = @"请轻点要识别的二维码";
    self.guide.hidden = YES;
    self.values = values;
    while (self.targets.count < values.count) {
        UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
        button.frame = CGRectMake(0, 0, 48, 48);
        button.layer.cornerRadius = 24;
        button.backgroundColor = UIColor.systemBlueColor;
        [button setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
        [button setTitle:@"选择" forState:UIControlStateNormal];
        button.tag = self.targets.count;
        [button addTarget:self action:@selector(selectCode:) forControlEvents:UIControlEventTouchUpInside];
        [self.view insertSubview:button aboveSubview:self.guide];
        [self.targets addObject:button];
    }
    for (UIButton *button in self.targets) {
        NSUInteger i = (NSUInteger)button.tag;
        button.hidden = i >= values.count;
        if (!button.hidden) button.center = points[i].CGPointValue;
    }
}

- (void)selectCode:(UIButton *)sender {
    NSUInteger index = (NSUInteger)sender.tag;
    if (index < self.values.count) [self finish:HBScanOK text:self.values[index]];
}

- (void)cancelScan { [self finish:HBScanCancel text:nil]; }
- (void)moreOptions { [self finish:HBScanMore text:nil]; }
- (void)background:(NSNotification *)note { [self cancelScan]; }
- (void)failed:(NSNotification *)note {
    dispatch_async(dispatch_get_main_queue(), ^{
        [self finish:HBScanUnavailable text:nil];
    });
}

- (void)stopCapture {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    AVCaptureSession *session = self.capture;
    if (session) dispatch_async(self.captureQueue, ^{ [session stopRunning]; });
}

- (void)finish:(HBScanStatus)status text:(NSString *)text {
    if (self.finishing) return;
    self.finishing = YES;
    [self stopCapture];
    void (^callback)(HBScanStatus, NSData *) = self.completion;
    self.completion = nil;
    self.values = nil;
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    [self dismissViewControllerAnimated:NO completion:^{
        if (callback) callback(status, data);
    }];
}

- (void)dealloc {
    // 宿主主动销毁窗口时仍归还 Rust 持有的一次性回调。
    if (_completion) {
        [self stopCapture];
        _completion(HBScanCancel, nil);
    }
}
@end

void hbut_scan_qr(void *controller, void *context, HBScanCallback callback) {
    UIViewController *host = (__bridge UIViewController *)controller;
    NSString *usage = [NSBundle.mainBundle objectForInfoDictionaryKey:@"NSCameraUsageDescription"];
    if (![NSThread isMainThread] || !host.viewIfLoaded.window || host.presentedViewController ||
        host.isBeingDismissed || !usage.length) {
        callback(context, HBScanUnavailable, NULL, 0);
        return;
    }
    HBQrScanner *scanner = [HBQrScanner new];
    scanner.modalPresentationStyle = UIModalPresentationFullScreen;
    scanner.completion = ^(HBScanStatus status, NSData *data) {
        callback(context, status, data.bytes, data.length);
    };
    [host presentViewController:scanner animated:NO completion:nil];
}
