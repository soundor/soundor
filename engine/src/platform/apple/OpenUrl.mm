// openWithSystem() on Apple systems: NSWorkspace on macOS, which opens the
// user's default browser or mail client. An iOS plugin is an app extension,
// which may not open URLs itself.

#include "platform/UrlOpener.h"

#include <TargetConditionals.h>
#if ! TARGET_OS_IPHONE
    #import <AppKit/AppKit.h>
#endif

#include <optional>
#include <string>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    std::optional<std::string> openWithSystem(const std::string& url)
    {
#if TARGET_OS_IPHONE
        (void)url;
        return "this system cannot open URLs";
#else
        @autoreleasepool
        {
            NSString* text = [NSString stringWithUTF8String:url.c_str()];
            NSURL* target = text != nil ? [NSURL URLWithString:text] : nil;
            if (target == nil)
                return "the system cannot read the URL";
            if ([NSWorkspace.sharedWorkspace openURL:target])
                return std::nullopt;
            return "the system found no application to open it";
        }
#endif
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
