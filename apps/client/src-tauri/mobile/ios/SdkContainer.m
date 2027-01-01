#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#include <stdbool.h>
#include <string.h>

extern bool hbut_sdk_event(const char *session, const char *action, const char *url);

// 每次启动创建新的临时数据存储。无自定义脚本、消息处理器、外部跳转或游戏权限。
@interface HBUTSdkSurface : UIView <WKNavigationDelegate>
@property(nonatomic, copy) NSString *session;
@property(nonatomic, strong) WKWebView *page;
@property(nonatomic, strong) UILabel *origin;
@property(nonatomic) BOOL waiting;
@property(nonatomic) BOOL forwardedThisPage;
@end

static HBUTSdkSurface *activeSurface;

@implementation HBUTSdkSurface

- (BOOL)event:(const char *)action URL:(NSURL *)url {
    return self == activeSurface && hbut_sdk_event(self.session.UTF8String, action,
                                                   url.absoluteString.UTF8String ?: "");
}

- (void)close {
    if (activeSurface != self) return;
    [self event:"close" URL:nil];
    self.page.navigationDelegate = nil;
    [self.page stopLoading];
    [self removeFromSuperview];
    activeSurface = nil;
}

- (void)open:(NSURL *)url host:(UIView *)host rules:(NSString *)rules {
    self.backgroundColor = UIColor.systemBackgroundColor;
    self.frame = host.bounds;
    self.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [host addSubview:self];

    UIButton *exit = [UIButton buttonWithType:UIButtonTypeSystem];
    [exit setTitle:@"关闭" forState:UIControlStateNormal];
    [exit addTarget:self action:@selector(close) forControlEvents:UIControlEventTouchUpInside];
    self.origin = [UILabel new];
    self.origin.text = @"正在打开…";
    self.origin.font = [UIFont preferredFontForTextStyle:UIFontTextStyleFootnote];
    self.origin.adjustsFontForContentSizeCategory = YES;

    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];
    config.preferences.javaScriptCanOpenWindowsAutomatically = NO;
    // 仅用于触发授权页已有的导航逻辑。是否可恢复由宿主和本人接口共同校验。
    config.applicationNameForUserAgent = @"MiniHBUT-AppCenter/1.0";
    self.page = [[WKWebView alloc] initWithFrame:CGRectZero configuration:config];
    self.page.navigationDelegate = self;
    self.page.allowsBackForwardNavigationGestures = NO;
    for (UIView *view in @[exit, self.origin, self.page]) {
        view.translatesAutoresizingMaskIntoConstraints = NO;
        [self addSubview:view];
    }
    UILayoutGuide *safe = self.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [exit.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:8],
        [exit.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [exit.widthAnchor constraintEqualToConstant:60],
        [exit.heightAnchor constraintEqualToConstant:48],
        [self.origin.leadingAnchor constraintEqualToAnchor:exit.trailingAnchor constant:8],
        [self.origin.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-12],
        [self.origin.centerYAnchor constraintEqualToAnchor:exit.centerYAnchor],
        [self.page.topAnchor constraintEqualToAnchor:exit.bottomAnchor],
        [self.page.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [self.page.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [self.page.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor]
    ]];
    // 规则编译成功前不允许发起页面请求；过期的异步结果不能唤醒另一个窗口。
    [[WKContentRuleListStore defaultStore]
        compileContentRuleListForIdentifier:@"hbut-sdk-navigation"
        encodedContentRuleList:rules
        completionHandler:^(WKContentRuleList *list, NSError *error) {
            if (self != activeSurface) return;
            if (!list || error) {
                self.origin.text = @"无法启用独立浏览环境，请关闭后重试";
                return;
            }
            [self.page.configuration.userContentController addContentRuleList:list];
            [self.page loadRequest:[NSURLRequest requestWithURL:url]];
        }];
}

- (void)webView:(WKWebView *)page decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSURL *target = action.request.URL;
    if (page != self.page || !action.targetFrame.isMainFrame) {
        decide(WKNavigationActionPolicyCancel);
        return;
    }
    if ([target.scheme.lowercaseString isEqualToString:@"minihbut"]) {
        decide(WKNavigationActionPolicyCancel);
        WKSecurityOrigin *source = action.sourceFrame.securityOrigin;
        if (self.waiting || self.forwardedThisPage || !action.sourceFrame.isMainFrame ||
            ![source.protocol isEqualToString:@"https"] || ![source.host isEqualToString:page.URL.host] ||
            (source.port != 0 && source.port != 443) || ![self event:"issuer" URL:page.URL]) return;
        self.forwardedThisPage = YES;
        self.waiting = YES;
        if ([self event:"login" URL:target]) {
            [self endEditing:YES];
            self.hidden = YES;
        } else {
            [self close];
        }
        return;
    }
    decide([self event:"page" URL:target] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)page decidePolicyForNavigationResponse:(WKNavigationResponse *)response
    decisionHandler:(void (^)(WKNavigationResponsePolicy))decide {
    BOOL allow = page == self.page && response.isForMainFrame && response.canShowMIMEType &&
                 [self event:"page" URL:response.response.URL];
    decide(allow ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyCancel);
}

- (void)webView:(WKWebView *)page didCommitNavigation:(WKNavigation *)navigation {
    // 新的顶层页面可以再次发起登录，来源和本次请求仍由宿主逐次核验。
    self.forwardedThisPage = NO;
    self.origin.text = page.URL.host;
}

- (void)webView:(WKWebView *)page didFailProvisionalNavigation:(WKNavigation *)navigation
      withError:(NSError *)error {
    if (error.code != NSURLErrorCancelled && !self.waiting) [self close];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    [self close];
}
@end

bool hbut_sdk_view(void *controller, const char *session, const char *action, const char *url,
                   const char *rules) {
    if (!controller || !session || !action || !url || ![NSThread isMainThread]) return false;
    NSString *key = [NSString stringWithUTF8String:session];
    UIViewController *host = (__bridge UIViewController *)controller;
    if (strcmp(action, "open") == 0) {
        if (!rules || !*rules || activeSurface || !host.viewIfLoaded.window ||
            host.presentedViewController) return false;
        NSURL *target = [NSURL URLWithString:[NSString stringWithUTF8String:url]];
        if (!target || !hbut_sdk_event(session, "page", target.absoluteString.UTF8String)) return false;
        activeSurface = [HBUTSdkSurface new];
        activeSurface.session = key;
        [activeSurface open:target host:host.view rules:[NSString stringWithUTF8String:rules]];
        return true;
    }
    if (![activeSurface.session isEqualToString:key]) return false;
    if (strcmp(action, "close") == 0) {
        [activeSurface close];
        return true;
    }
    if (strcmp(action, "show") != 0 || !activeSurface.waiting || activeSurface.superview != host.view) return false;
    activeSurface.waiting = NO;
    activeSurface.hidden = NO;
    [host.view bringSubviewToFront:activeSurface];
    return true;
}
