// systemFileDialogs() on Apple systems: NSSavePanel and NSOpenPanel on macOS,
// sheets on the host's window that holds the editor. A sheet is not modal to the
// application: the host's other windows and its run loop go on, and nothing
// waits for it on the stack, so the editor can go while it shows. An iOS
// plugin is an app extension, for which there is none yet.

#include "platform/FileDialogs.h"

#include <TargetConditionals.h>

#if TARGET_OS_IPHONE
namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    std::shared_ptr<FileDialogs> systemFileDialogs(std::function<void*()>)
    {
        return nullptr;
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
#else

    #include "platform/ModuleResources.h"

    #import <AppKit/AppKit.h>

    #include <chrono>
    #include <functional>
    #include <memory>
    #include <string>
    #include <utility>
    #include <vector>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    namespace
    {
        // Panels whose handler, which is this module's code, has yet to run.
        // The main thread's only.
        int pendingPanels = 0;
        bool releaseRegistered = false;

        // A dismissed panel's handler runs when its sheet has gone, which the
        // run loop does: waited for, briefly, before the module's code can go.
        void finishPanels()
        {
            releaseRegistered = false;
            const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(2);
            while (pendingPanels > 0 && std::chrono::steady_clock::now() < deadline)
                CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.01, true);
        }

        // What a panel's handler and the FileDialogs that shows it share.
        struct Shown
        {
            NSSavePanel* panel = nil;
            NSWindow* sheetOf = nil;
            bool dismissed = false;
        };

        FileDialogs::Choice chosen(NSSavePanel* panel)
        {
            // An open panel is a save panel, with its own list.
            NSArray<NSURL*>* urls = nil;
            if ([panel isKindOfClass:[NSOpenPanel class]])
                urls = static_cast<NSOpenPanel*>(panel).URLs;
            else if (panel.URL != nil)
                urls = @[ panel.URL ];
            FileDialogs::Files files;
            for (NSURL* url in urls)
            {
                const char* path = url.fileURL ? url.fileSystemRepresentation : nullptr;
                if (path == nullptr)
                    return FileDialogs::Failure { "what was chosen is not a file on this computer" };
                files.emplace_back(path);
            }
            return files;
        }

        class MacFileDialogs final : public FileDialogs
        {
        public:
            explicit MacFileDialogs(std::function<void*()> window) : editorWindow(std::move(window)) {}
            ~MacFileDialogs() override { close(); }
            MacFileDialogs(const MacFileDialogs&) = delete;
            MacFileDialogs& operator=(const MacFileDialogs&) = delete;

            void save(std::string name, Completion complete) override
            {
                @autoreleasepool
                {
                    NSSavePanel* panel = [NSSavePanel savePanel];
                    NSString* suggested = [NSString stringWithUTF8String:name.c_str()];
                    if (suggested != nil)
                        panel.nameFieldStringValue = suggested;
                    panel.canCreateDirectories = YES;
                    panel.extensionHidden = NO;
                    show(panel, std::move(complete));
                }
            }

            void open(std::vector<std::string> types, bool multiple, Completion complete) override
            {
                @autoreleasepool
                {
                    NSOpenPanel* panel = [NSOpenPanel openPanel];
                    panel.canChooseFiles = YES;
                    panel.canChooseDirectories = NO;
                    panel.allowsMultipleSelection = multiple ? YES : NO;
                    // Its extensions are the last part of a name only, without
                    // the dot: ".preset.json" is "json" here.
                    NSMutableArray<NSString*>* extensions = [NSMutableArray array];
                    for (const std::string& type : types)
                        [extensions addObject:@(type.substr(type.rfind('.') + 1).c_str())];
                        // Its replacement needs the UniformTypeIdentifiers
                        // framework, and a type for every extension.
    #pragma clang diagnostic push
    #pragma clang diagnostic ignored "-Wdeprecated-declarations"
                    panel.allowedFileTypes = extensions;
    #pragma clang diagnostic pop
                    show(panel, std::move(complete));
                }
            }

            void dismiss() override { close(); }

        private:
            void show(NSSavePanel* panel, Completion complete)
            {
                close();
                NSView* view = editorWindow ? (__bridge NSView*)editorWindow() : nil;
                auto state = std::make_shared<Shown>();
                state->panel = panel;
                state->sheetOf = view.window;
                shown = state;
                if (! std::exchange(releaseRegistered, true))
                    releaseWithModule(finishPanels);
                ++pendingPanels;
                auto handler = ^(NSModalResponse response) {
                  --pendingPanels;
                  if (response != NSModalResponseOK || state->dismissed)
                      complete(Files {});
                  else
                      complete(chosen(state->panel));
                  state->panel = nil;
                  state->sheetOf = nil;
                };
                if (state->sheetOf != nil)
                    [panel beginSheetModalForWindow:state->sheetOf completionHandler:handler];
                else
                    [panel beginWithCompletionHandler:handler];
            }

            void close()
            {
                const auto state = std::exchange(shown, nullptr);
                if (state == nullptr || state->panel == nil)
                    return;
                state->dismissed = true;
                // cancel: ends a sheet and a window of its own alike.
                [state->panel cancel:nil];
            }

            std::function<void*()> editorWindow;
            std::shared_ptr<Shown> shown;
        };
    } // namespace

    std::shared_ptr<FileDialogs> systemFileDialogs(std::function<void*()> editorWindow)
    {
        return std::make_shared<MacFileDialogs>(std::move(editorWindow));
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform

#endif
