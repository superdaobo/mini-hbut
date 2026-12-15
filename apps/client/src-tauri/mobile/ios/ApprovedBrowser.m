#import <UIKit/UIKit.h>
#import <dispatch/dispatch.h>
#import <dlfcn.h>
#import <objc/message.h>
#import <objc/runtime.h>
#include <stdbool.h>

// SafariServices 是系统框架，但 Tauri 的 iOS 工程不会为 Rust 静态库里的符号
// 自动补链接参数；直接引用 SFSafariViewController 会让 Xcode 最终链接报
// undefined symbol。这里在运行时加载系统框架并动态调用，保持宿主只链接 UIKit。
static Class HBUTSafariViewControllerClass(void) {
    static Class safariClass = Nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        void *handle = dlopen("/System/Library/Frameworks/SafariServices.framework/SafariServices", RTLD_LAZY | RTLD_LOCAL);
        if (handle) {
            safariClass = NSClassFromString(@"SFSafariViewController");
        }
    });
    return safariClass;
}

// Called synchronously on the host WebView's UI thread after Rust checks the
// launch origin. Safari owns navigation and dismissal, without a script bridge.
bool hbut_present_approved_browser(void *controller, const char *address) {
    if (!controller || !address || ![NSThread isMainThread]) return false;
    UIViewController *host = (__bridge UIViewController *)controller;
    if (!host.viewIfLoaded.window || host.presentedViewController || host.isBeingDismissed) {
        return false;
    }
    NSURL *url = [NSURL URLWithString:[NSString stringWithUTF8String:address]];
    if (![url.scheme.lowercaseString isEqualToString:@"https"] ||
        !url.host.length || url.user || url.password) return false;
    Class safariClass = HBUTSafariViewControllerClass();
    if (!safariClass) return false;

    // 通过 void * 中转动态方法返回值，避免 ARC 误判所有权。
    void *browser = ((void *(*)(void *, SEL))objc_msgSend)(
        (void *)(__bridge void *)safariClass, sel_registerName("alloc"));
    if (!browser) return false;
    browser = ((void *(*)(void *, SEL, NSURL *))objc_msgSend)(
        browser, sel_registerName("initWithURL:"), url);
    if (!browser) return false;
    // SFSafariViewControllerDismissButtonStyleClose = 1
    ((void (*)(void *, SEL, NSInteger))objc_msgSend)(
        browser, sel_registerName("setDismissButtonStyle:"), 1);
    ((void (*)(void *, SEL, void *, BOOL, void *))objc_msgSend)(
        (void *)(__bridge void *)host,
        sel_registerName("presentViewController:animated:completion:"),
        browser, YES, NULL);
    // present 会持有 controller，释放 alloc/init 的 +1 引用。
    ((void (*)(void *, SEL))objc_msgSend)(browser, sel_registerName("release"));
    return true;
}
