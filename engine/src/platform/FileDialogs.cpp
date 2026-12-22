#include "platform/FileDialogs.h"

#if ! defined(__APPLE__)

    #include "platform/ModuleResources.h"

    #include <atomic>
    #include <exception>
    #include <functional>
    #include <memory>
    #include <mutex>
    #include <string>
    #include <thread>
    #include <utility>
    #include <vector>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    #if defined(__linux__) || defined(_WIN32)
    namespace
    {
        // A window that shows, on its thread. An editor that goes dismisses
        // it without waiting; the thread is joined when the next one opens,
        // or by releaseModuleResources(), before the module's code can go.
        struct OpenWindow
        {
            std::shared_ptr<CancellationToken> dismissed;
            std::shared_ptr<std::atomic<bool>> ended;
            std::thread thread;
        };

        struct OpenWindows
        {
            std::mutex mutex;
            std::vector<OpenWindow> all;
            bool registered = false;
        };

        // Never destroyed (releaseWithModule()).
        OpenWindows& openWindows()
        {
            static auto* const shared = new OpenWindows(); // NOLINT(cppcoreguidelines-owning-memory)
            return *shared;
        }

        void endAll()
        {
            std::vector<OpenWindow> ending;
            {
                OpenWindows& open = openWindows();
                const std::scoped_lock lock(open.mutex);
                ending = std::exchange(open.all, {});
                open.registered = false;
            }
            for (const OpenWindow& window : ending)
                window.dismissed->cancel();
            for (OpenWindow& window : ending)
                joinFileWindow(window.thread);
        }

        void start(FileWindow window, const std::shared_ptr<CancellationToken>& dismissed,
                   FileDialogs::Completion complete)
        {
            OpenWindows& open = openWindows();
            const std::scoped_lock lock(open.mutex);
            std::erase_if(open.all,
                          [](OpenWindow& past)
                          {
                              if (! past.ended->load(std::memory_order_acquire))
                                  return false;
                              past.thread.join();
                              return true;
                          });
            if (! std::exchange(open.registered, true))
                releaseWithModule(endAll);
            auto ended = std::make_shared<std::atomic<bool>>(false);
            std::thread thread(
                [window = std::move(window), dismissed, ended, complete = std::move(complete)]
                {
                    FileDialogs::Choice choice;
                    try
                    {
                        choice = showFileWindow(window, *dismissed);
                    }
                    catch (const std::exception& error)
                    {
                        choice = FileDialogs::Failure { error.what() };
                    }
                    if (dismissed->isCancelled())
                        choice = FileDialogs::Files {};
                    complete(std::move(choice));
                    ended->store(true, std::memory_order_release);
                });
            open.all.push_back({ dismissed, std::move(ended), std::move(thread) });
        }

        class SystemFileDialogs final : public FileDialogs
        {
        public:
            explicit SystemFileDialogs(std::function<void*()> window) : editorWindow(std::move(window)) {}
            ~SystemFileDialogs() override { close(); }
            SystemFileDialogs(const SystemFileDialogs&) = delete;
            SystemFileDialogs& operator=(const SystemFileDialogs&) = delete;

            void save(std::string name, Completion complete) override
            {
                show({ .kind = FileWindow::Kind::Save, .name = std::move(name) }, std::move(complete));
            }

            void open(std::vector<std::string> types, bool multiple, Completion complete) override
            {
                show({ .kind = FileWindow::Kind::Open, .types = std::move(types), .multiple = multiple },
                     std::move(complete));
            }

            void dismiss() override { close(); }

        private:
            void show(FileWindow window, Completion complete)
            {
                close();
                shown = std::make_shared<CancellationToken>();
                window.parent = parentWindow(editorWindow ? editorWindow() : nullptr);
                start(std::move(window), shown, std::move(complete));
            }

            void close() noexcept
            {
                if (shown != nullptr)
                    shown->cancel();
                shown.reset();
            }

            std::function<void*()> editorWindow;
            std::shared_ptr<CancellationToken> shown;
        };
    } // namespace

    std::shared_ptr<FileDialogs> systemFileDialogs(std::function<void*()> editorWindow)
    {
        return std::make_shared<SystemFileDialogs>(std::move(editorWindow));
    }
    #else
    std::shared_ptr<FileDialogs> systemFileDialogs(std::function<void*()>)
    {
        return nullptr;
    }
    #endif
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform

#endif
