#import <SafariServices/SafariServices.h>
#import <UIKit/UIKit.h>
#include <stdbool.h>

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
    SFSafariViewController *browser = [[SFSafariViewController alloc] initWithURL:url];
    browser.dismissButtonStyle = SFSafariViewControllerDismissButtonStyleClose;
    [host presentViewController:browser animated:YES completion:nil];
    return true;
}
