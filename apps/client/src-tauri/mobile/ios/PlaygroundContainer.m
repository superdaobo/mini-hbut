#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <pthread.h>
#import <stdbool.h>
#import <stdlib.h>
#import <string.h>

// Rust 侧在 mini_app_container.rs 中导出（本文件仅在 iOS 编译链接）。
extern void hbut_playground_ios_on_event(const char *action, const char *detail);
extern void hbut_playground_ios_on_bridge_message(const char *json_body);

static NSString * const kHBUTBridgeMessageName = @"miniHbutContainer";
static NSString * const kHBUTPlaygroundHomeURL = @"https://playground.xn--vhq74jc2fzpchter27a.com/";
static NSUInteger const kHBUTMaxBridgeBodyBytes = 65536;

/// 主线程同步执行（已在主线程则直接执行，避免 dispatch_sync 死锁）。
static void HBUTRunOnMainSync(dispatch_block_t block) {
    if (!block) return;
    if (pthread_main_np()) {
        block();
    } else {
        dispatch_sync(dispatch_get_main_queue(), block);
    }
}

/// 主线程异步执行（UI 投递优先走异步，避免 Rust 工作线程持锁时与主线程互等）。
static void HBUTRunOnMainAsync(dispatch_block_t block) {
    if (!block) return;
    if (pthread_main_np()) {
        block();
    } else {
        dispatch_async(dispatch_get_main_queue(), block);
    }
}

static NSString *HBUTStringFromCString(const char *value) {
    if (!value) return @"";
    return [[NSString alloc] initWithUTF8String:value] ?: @"";
}

/// 判断是否为精确白名单 HTTPS origin（游乐场域名或身份服务域名，禁 userinfo 与非 443 端口）。
static BOOL HBUTIsAllowedHTTPSOrigin(NSURL *url) {
    if (!url) return NO;
    if (![url.scheme.lowercaseString isEqualToString:@"https"]) return NO;
    if (url.user != nil || url.password != nil) return NO;
    if (url.port != nil && url.port.integerValue != 443) return NO;

    NSString *host = url.host.lowercaseString;
    if (host.length == 0) return NO;
    static NSSet<NSString *> *allowedHosts = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        allowedHosts = [NSSet setWithArray:@[
            @"playground.xn--vhq74jc2fzpchter27a.com",
            @"playground.湖北工业大学.com",
            @"mini.hbut.site"
        ]];
    });
    return [allowedHosts containsObject:host];
}

/// 判断 URL 是否为游乐场精确 origin（用于决定侧滑是 goBack 还是直接退出容器）。
static BOOL HBUTIsPlaygroundWebOrigin(NSURL *url) {
    if (!url) return NO;
    if (![url.scheme.lowercaseString isEqualToString:@"https"]) return NO;
    if (url.user != nil || url.password != nil) return NO;
    if (url.port != nil && url.port.integerValue != 443) return NO;
    NSString *host = url.host.lowercaseString;
    return [host isEqualToString:@"playground.xn--vhq74jc2fzpchter27a.com"] ||
           [host isEqualToString:@"playground.湖北工业大学.com"];
}

/// 判断是否为游乐场游戏子路由（例如 `#/play/hbut_stack` 或 `/play/hbut_stack`）。
static BOOL HBUTIsPlaygroundGameSubroute(NSURL *url) {
    if (!url) return NO;
    NSString *fragment = url.fragment.lowercaseString ?: @"";
    NSString *path = url.path.lowercaseString ?: @"";
    return [fragment hasPrefix:@"play/"] ||
           [fragment hasPrefix:@"/play/"] ||
           [path hasPrefix:@"/play/"];
}

/// 找到当前前台 Scene 的窗口（优先 keyWindow，兼容多 Scene 与普通 AppDelegate.window）。
static UIWindow *HBUTKeyWindow(void) {
    UIWindow *fallback = nil;
    for (UIScene *scene in [UIApplication sharedApplication].connectedScenes) {
        if (![scene isKindOfClass:[UIWindowScene class]]) continue;
        if (scene.activationState != UISceneActivationStateForegroundActive) continue;
        UIWindowScene *windowScene = (UIWindowScene *)scene;
        for (UIWindow *window in windowScene.windows) {
            if (window.isKeyWindow) return window;
            if (!fallback) fallback = window;
        }
    }
    UIWindow *delegateWindow = [UIApplication sharedApplication].delegate.window;
    if (delegateWindow) return delegateWindow;
    return fallback;
}

/// 从根控制器向下找最顶层的 presentedViewController，避免重复 present 警告。
static UIViewController *HBUTTopViewController(UIWindow *window) {
    UIViewController *controller = window.rootViewController;
    while (controller.presentedViewController && !controller.presentedViewController.isBeingDismissed) {
        controller = controller.presentedViewController;
    }
    return controller;
}

/// 弱引用代理，打断 WKUserContentController -> handler -> webView 的循环引用。
@interface HBUTWeakScriptMessageHandler : NSObject <WKScriptMessageHandler>
@property (nonatomic, weak) id<WKScriptMessageHandler> target;
- (instancetype)initWithTarget:(id<WKScriptMessageHandler>)target;
@end

@implementation HBUTWeakScriptMessageHandler
- (instancetype)initWithTarget:(id<WKScriptMessageHandler>)target {
    self = [super init];
    if (self) {
        _target = target;
    }
    return self;
}
- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    [self.target userContentController:userContentController didReceiveScriptMessage:message];
}
@end

@interface HBUTPlaygroundContainerController : NSObject <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler>
@property (nonatomic, strong) UIView *containerView;
@property (nonatomic, strong) WKWebView *webView;
@property (nonatomic, strong) UIVisualEffectView *capsuleView;
@property (nonatomic, strong) UIScreenEdgePanGestureRecognizer *edgePanGesture;
@property (nonatomic, strong) UIViewController *hostViewController;
@end

static HBUTPlaygroundContainerController *g_container = nil;
static NSString *g_playground_last_url = nil;

@implementation HBUTPlaygroundContainerController

- (BOOL)buildUIWithStartURL:(NSURL *)startURL bridgeScript:(NSString *)bridgeScript {
    UIWindow *window = HBUTKeyWindow();
    if (!window) {
        return NO;
    }

    UIView *container = [[UIView alloc] initWithFrame:window.bounds];
    container.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    container.backgroundColor = [UIColor colorWithRed:0xF4 / 255.0 green:0xF6 / 255.0 blue:0xF5 / 255.0 alpha:1.0];
    container.clipsToBounds = YES;

    WKWebViewConfiguration *configuration = [[WKWebViewConfiguration alloc] init];
    // 使用默认持久化 DataStore，关闭容器后重开仍保留服务端会话 Cookie。
    configuration.websiteDataStore = [WKWebsiteDataStore defaultDataStore];
    configuration.applicationNameForUserAgent = @"MiniHBUT-AppCenter/1.0";
    configuration.allowsInlineMediaPlayback = YES;
    if (@available(iOS 10.0, *)) {
        configuration.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
    }

    WKUserContentController *userContent = [[WKUserContentController alloc] init];
    HBUTWeakScriptMessageHandler *proxy = [[HBUTWeakScriptMessageHandler alloc] initWithTarget:self];
    [userContent addScriptMessageHandler:proxy name:kHBUTBridgeMessageName];
    if (bridgeScript.length > 0) {
        WKUserScript *userScript = [[WKUserScript alloc]
            initWithSource:bridgeScript
            injectionTime:WKUserScriptInjectionTimeAtDocumentStart
            forMainFrameOnly:YES];
        [userContent addUserScript:userScript];
    }
    configuration.userContentController = userContent;

    WKWebView *webView = [[WKWebView alloc] initWithFrame:container.bounds configuration:configuration];
    webView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    webView.navigationDelegate = self;
    webView.UIDelegate = self;
    webView.opaque = YES;
    webView.backgroundColor = container.backgroundColor;
    if (@available(iOS 11.0, *)) {
        webView.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentAutomatic;
    }
    self.containerView = container;
    self.webView = webView;

    [container addSubview:webView];
    [self installCapsuleInView:container];

    UIScreenEdgePanGestureRecognizer *edgePan =
        [[UIScreenEdgePanGestureRecognizer alloc] initWithTarget:self action:@selector(handleEdgePan:)];
    edgePan.edges = UIRectEdgeLeft;
    [container addGestureRecognizer:edgePan];
    self.edgePanGesture = edgePan;

    UIViewController *root = window.rootViewController;
    UIViewController *host = [[UIViewController alloc] init];
    host.view = container;
    self.hostViewController = host;
    if (root) {
        [root addChildViewController:host];
        [root.view addSubview:container];
        [host didMoveToParentViewController:root];
        [root.view bringSubviewToFront:container];
    } else {
        [window addSubview:container];
        [window bringSubviewToFront:container];
    }

    g_playground_last_url = [startURL.absoluteString copy];
    [webView loadRequest:[NSURLRequest requestWithURL:startURL cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:30]];
    return YES;
}

- (void)installCapsuleInView:(UIView *)container {
    UIBlurEffect *blur = [UIBlurEffect effectWithStyle:UIBlurEffectStyleSystemMaterialLight];
    UIVisualEffectView *capsule = [[UIVisualEffectView alloc] initWithEffect:blur];
    capsule.translatesAutoresizingMaskIntoConstraints = NO;
    capsule.layer.cornerRadius = 18.0;
    capsule.layer.masksToBounds = YES;
    capsule.layer.borderWidth = 0.5;
    capsule.layer.borderColor = [UIColor colorWithWhite:0.0 alpha:0.12].CGColor;

    UIView *content = capsule.contentView;
    UIButton *moreButton = [UIButton buttonWithType:UIButtonTypeSystem];
    [moreButton setTitle:@"更多" forState:UIControlStateNormal];
    [moreButton setTitleColor:[UIColor colorWithWhite:0.12 alpha:1.0] forState:UIControlStateNormal];
    moreButton.titleLabel.font = [UIFont systemFontOfSize:13.0 weight:UIFontWeightMedium];
    moreButton.translatesAutoresizingMaskIntoConstraints = NO;
    [moreButton addTarget:self action:@selector(onMoreTapped) forControlEvents:UIControlEventTouchUpInside];

    UIView *separator = [[UIView alloc] init];
    separator.translatesAutoresizingMaskIntoConstraints = NO;
    separator.backgroundColor = [UIColor colorWithWhite:0.0 alpha:0.12];

    UIButton *closeButton = [UIButton buttonWithType:UIButtonTypeSystem];
    [closeButton setTitle:@"✕" forState:UIControlStateNormal];
    [closeButton setTitleColor:[UIColor colorWithWhite:0.12 alpha:1.0] forState:UIControlStateNormal];
    closeButton.titleLabel.font = [UIFont systemFontOfSize:14.0 weight:UIFontWeightMedium];
    closeButton.translatesAutoresizingMaskIntoConstraints = NO;
    [closeButton addTarget:self action:@selector(onCloseTapped) forControlEvents:UIControlEventTouchUpInside];

    [content addSubview:moreButton];
    [content addSubview:separator];
    [content addSubview:closeButton];

    // 必须先把 capsule 加入 container 视图层级，再激活跨父视图约束（capsule -> container），
    // 否则 iOS 会因「无共同祖先视图」抛出 NSInvalidArgumentException 导致 App 闪退。
    [container addSubview:capsule];
    self.capsuleView = capsule;

    [NSLayoutConstraint activateConstraints:@[
        [capsule.widthAnchor constraintEqualToConstant:96.0],
        [capsule.heightAnchor constraintEqualToConstant:36.0],
        [capsule.topAnchor constraintEqualToAnchor:container.safeAreaLayoutGuide.topAnchor constant:6.0],
        [capsule.trailingAnchor constraintEqualToAnchor:container.safeAreaLayoutGuide.trailingAnchor constant:-8.0],

        [moreButton.leadingAnchor constraintEqualToAnchor:content.leadingAnchor],
        [moreButton.topAnchor constraintEqualToAnchor:content.topAnchor],
        [moreButton.bottomAnchor constraintEqualToAnchor:content.bottomAnchor],
        [moreButton.widthAnchor constraintEqualToConstant:58.0],

        [separator.leadingAnchor constraintEqualToAnchor:moreButton.trailingAnchor],
        [separator.centerYAnchor constraintEqualToAnchor:content.centerYAnchor],
        [separator.widthAnchor constraintEqualToConstant:0.5],
        [separator.heightAnchor constraintEqualToConstant:20.0],

        [closeButton.leadingAnchor constraintEqualToAnchor:separator.trailingAnchor],
        [closeButton.trailingAnchor constraintEqualToAnchor:content.trailingAnchor],
        [closeButton.topAnchor constraintEqualToAnchor:content.topAnchor],
        [closeButton.bottomAnchor constraintEqualToAnchor:content.bottomAnchor]
    ]];
}

- (void)onCloseTapped {
    hbut_playground_ios_on_event("close", "");
}

- (void)onMoreTapped {
    UIViewController *presenter = self.hostViewController ?: HBUTTopViewController(HBUTKeyWindow());
    if (!presenter || presenter.presentedViewController || self.containerView.window == nil) return;
    if (self.containerView.superview) {
        [self.containerView.superview bringSubviewToFront:self.containerView];
    }

    __weak typeof(self) weakSelf = self;
    UIAlertController *sheet = [UIAlertController alertControllerWithTitle:@"湖工游乐场" message:nil preferredStyle:UIAlertControllerStyleActionSheet];

    [sheet addAction:[UIAlertAction actionWithTitle:@"刷新页面" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        [weakSelf.webView reload];
    }]];

    [sheet addAction:[UIAlertAction actionWithTitle:@"在浏览器打开" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        NSURL *home = [NSURL URLWithString:kHBUTPlaygroundHomeURL];
        if (home) {
            [[UIApplication sharedApplication] openURL:home options:@{} completionHandler:nil];
        }
    }]];

    [sheet addAction:[UIAlertAction actionWithTitle:@"退出登录" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *action) {
        hbut_playground_ios_on_event("logout", "");
    }]];

    [sheet addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];

    UIPopoverPresentationController *popover = sheet.popoverPresentationController;
    if (popover) {
        UIView *anchorView = self.capsuleView ?: self.containerView;
        popover.sourceView = anchorView;
        popover.sourceRect = anchorView.bounds;
        popover.permittedArrowDirections = UIPopoverArrowDirectionUp;
    }
    [presenter presentViewController:sheet animated:YES completion:nil];
}

- (void)handleEdgePan:(UIScreenEdgePanGestureRecognizer *)recognizer {
    if (recognizer.state != UIGestureRecognizerStateRecognized) return;
    NSURL *current = self.webView.URL;
    if (current && HBUTIsPlaygroundWebOrigin(current)) {
        // 游乐场游戏子路由优先回退浏览器 history，让前端 hashchange 关闭游戏 iframe。
        if (self.webView.canGoBack && HBUTIsPlaygroundGameSubroute(current)) {
            [self.webView goBack];
            return;
        }
        hbut_playground_ios_on_event("back", "");
        return;
    }
    if (self.webView.canGoBack && current) {
        [self.webView goBack];
    } else {
        hbut_playground_ios_on_event("back", "");
    }
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.name isEqualToString:kHBUTBridgeMessageName]) return;
    // 安全红线：只接受主框架发起的桥消息，拒绝任何 iframe 伪造授权/登出请求。
    WKFrameInfo *frameInfo = message.frameInfo;
    if (!frameInfo || !frameInfo.mainFrame) return;
    NSURL *frameURL = frameInfo.request.URL;
    if (!HBUTIsPlaygroundWebOrigin(frameURL)) return;

    id body = message.body;
    NSString *payload = nil;
    if ([body isKindOfClass:[NSString class]]) {
        payload = (NSString *)body;
    } else if ([body isKindOfClass:[NSDictionary class]] || [body isKindOfClass:[NSArray class]]) {
        if ([NSJSONSerialization isValidJSONObject:body]) {
            NSData *data = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil];
            if (data) {
                payload = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
            }
        }
    }
    if (!payload) return;
    NSData *utf8 = [payload dataUsingEncoding:NSUTF8StringEncoding];
    if (!utf8 || utf8.length == 0 || utf8.length > kHBUTMaxBridgeBodyBytes) return;
    hbut_playground_ios_on_bridge_message(utf8.bytes);
}

#pragma mark - WKNavigationDelegate

- (void)updateLastURL:(NSURL *)url {
    if (url.absoluteString.length > 0) {
        g_playground_last_url = [url.absoluteString copy];
    }
}

- (BOOL)handleNavigationAction:(WKNavigationAction *)navigationAction {
    NSURL *url = navigationAction.request.URL;
    if (!url) return NO;
    NSString *scheme = url.scheme.lowercaseString;
    BOOL isMainFrame = navigationAction.targetFrame && navigationAction.targetFrame.isMainFrame;

    if (!navigationAction.targetFrame || !isMainFrame) {
        // 子框架 iframe 或新窗口请求：只放行白名单 HTTPS / about:blank，绝不在容器内打开任意站点。
        if ([scheme isEqualToString:@"about"]) {
            return YES;
        }
        if ([scheme isEqualToString:@"https"] && HBUTIsAllowedHTTPSOrigin(url)) {
            return YES;
        }
        if (navigationAction.targetFrame == nil && ([scheme isEqualToString:@"https"] || [scheme isEqualToString:@"http"])) {
            [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:nil];
        } else if ([scheme isEqualToString:@"minihbut"] && navigationAction.sourceFrame.isMainFrame) {
            // 新窗口没有可验证的目标主框架，沿用显式确认。子框架不转发登录请求。
            hbut_playground_ios_on_event("school_login_manual", url.absoluteString.UTF8String);
        }
        return NO;
    }

    if ([scheme isEqualToString:@"minihbut"]) {
        if (!navigationAction.sourceFrame.isMainFrame) return NO;
        BOOL controlled = HBUTIsAllowedHTTPSOrigin(navigationAction.sourceFrame.request.URL);
        hbut_playground_ios_on_event(controlled ? "school_login_deeplink" : "school_login_manual",
                                     url.absoluteString.UTF8String);
        return NO;
    }

    if ([scheme isEqualToString:@"https"]) {
        if (HBUTIsAllowedHTTPSOrigin(url)) {
            [self updateLastURL:url];
            return YES;
        }
        [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:nil];
        return NO;
    }

    if ([scheme isEqualToString:@"http"]) {
        // 明文 HTTP 不进入内嵌容器，统一交系统浏览器处理。
        [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:nil];
        return NO;
    }

    return NO;
}

- (void)webView:(WKWebView *)webView decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    decisionHandler([self handleNavigationAction:navigationAction] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)webView didCommitNavigation:(WKNavigation *)navigation {
    [self updateLastURL:webView.URL];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    [self updateLastURL:webView.URL];
}

- (WKWebView *)webView:(WKWebView *)webView createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration forNavigationAction:(WKNavigationAction *)navigationAction windowFeatures:(WKWindowFeatures *)windowFeatures {
    NSURL *url = navigationAction.request.URL;
    if ([url.scheme.lowercaseString isEqualToString:@"https"] || [url.scheme.lowercaseString isEqualToString:@"http"]) {
        [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:nil];
    }
    return nil;
}

@end

static void HBUTDestroyContainerOnMain(void) {
    HBUTPlaygroundContainerController *container = g_container;
    if (!container) return;
    g_container = nil;

    WKUserContentController *userContent = container.webView.configuration.userContentController;
    [userContent removeScriptMessageHandlerForName:kHBUTBridgeMessageName];
    container.webView.navigationDelegate = nil;
    container.webView.UIDelegate = nil;
    if (container.edgePanGesture) {
        [container.containerView removeGestureRecognizer:container.edgePanGesture];
        container.edgePanGesture = nil;
    }
    [container.webView stopLoading];
    if (container.hostViewController.parentViewController) {
        [container.hostViewController willMoveToParentViewController:nil];
        [container.hostViewController removeFromParentViewController];
    }
    [container.containerView removeFromSuperview];
    container.hostViewController = nil;
    container.webView = nil;
    container.capsuleView = nil;
    container.containerView = nil;
    g_playground_last_url = nil;
}

void hbut_playground_ios_open(const char *start_url, const char *bridge_script) {
    NSString *urlString = HBUTStringFromCString(start_url);
    NSString *scriptString = HBUTStringFromCString(bridge_script);
    HBUTRunOnMainSync(^{
        @try {
            NSURL *url = [NSURL URLWithString:urlString];
            if (!HBUTIsPlaygroundWebOrigin(url)) {
                return;
            }
            if (!HBUTKeyWindow()) {
                return;
            }
            HBUTDestroyContainerOnMain();
            HBUTPlaygroundContainerController *controller = [[HBUTPlaygroundContainerController alloc] init];
            g_container = controller;
            if (![controller buildUIWithStartURL:url bridgeScript:scriptString]) {
                HBUTDestroyContainerOnMain();
            }
        } @catch (NSException *exception) {
            (void)exception;
            HBUTDestroyContainerOnMain();
        }
    });
}

void hbut_playground_ios_close(void) {
    HBUTRunOnMainSync(^{
        @try {
            HBUTDestroyContainerOnMain();
        } @catch (NSException *exception) {
            (void)exception;
            g_container = nil;
        }
    });
}

bool hbut_playground_ios_is_open(void) {
    __block bool result = false;
    HBUTRunOnMainSync(^{
        result = g_container != nil && g_container.containerView != nil && g_container.containerView.superview != nil;
    });
    return result;
}

void hbut_playground_ios_navigate(const char *url) {
    NSString *urlString = HBUTStringFromCString(url);
    HBUTRunOnMainAsync(^{
        NSURL *parsed = [NSURL URLWithString:urlString];
        if (!HBUTIsAllowedHTTPSOrigin(parsed)) return;
        if (!g_container.webView) return;
        [g_container.webView loadRequest:[NSURLRequest requestWithURL:parsed]];
    });
}

void hbut_playground_ios_eval_js(const char *script) {
    NSString *scriptString = HBUTStringFromCString(script);
    if (scriptString.length == 0) return;
    HBUTRunOnMainAsync(^{
        if (!g_container.webView) return;
        [g_container.webView evaluateJavaScript:scriptString completionHandler:nil];
    });
}

const char *hbut_playground_ios_get_current_url(void) {
    __block char *result = NULL;
    HBUTRunOnMainSync(^{
        NSString *current = g_playground_last_url ?: g_container.webView.URL.absoluteString ?: @"";
        result = strdup(current.UTF8String ?: "");
    });
    return result;
}

void hbut_playground_ios_set_visible(bool visible) {
    HBUTRunOnMainAsync(^{
        if (!g_container.containerView) return;
        g_container.containerView.hidden = visible ? NO : YES;
    });
}

// 仅删除湖工游乐场域名的 Cookie，绝不影响主 App 或其它网站的数据。
void hbut_playground_ios_clear_playground_cookies(void) {
    HBUTRunOnMainAsync(^{
        WKHTTPCookieStore *store = [WKWebsiteDataStore defaultDataStore].httpCookieStore;
        [store getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
            for (NSHTTPCookie *cookie in cookies) {
                NSString *domain = cookie.domain.lowercaseString;
                BOOL isPlayground = [domain isEqualToString:@"playground.xn--vhq74jc2fzpchter27a.com"] ||
                                    [domain isEqualToString:@".playground.xn--vhq74jc2fzpchter27a.com"] ||
                                    [domain isEqualToString:@"playground.湖北工业大学.com"];
                if (isPlayground) {
                    [store deleteCookie:cookie completionHandler:nil];
                }
            }
        }];
    });
}
