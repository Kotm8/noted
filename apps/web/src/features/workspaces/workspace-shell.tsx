import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { useAssistant } from "../ai/assistant/context";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { isMobileLayout, useMobileLayout } from "../../lib/layout";
import { isAndroidPilot } from "../../lib/android-pilot";
import {
  syncAndroidRoute,
  useAndroidBackLayer,
  useAndroidRouteBack,
} from "../../lib/android-navigation";
import { finishStartup } from "../../lib/startup";
import { useLiveUpdates } from "../../lib/use-live-updates";
import { usePilotOffline } from "../../lib/android-pilot";
import { useOutboxSender } from "../notes/outbox";
import { JournalSidebar } from "../journals/journal-sidebar";
import { isAndroidApp } from "../notifications/android";
import { NotificationPrompt } from "../notifications/notification-prompt";
import { useNotifications } from "../notifications/use-notifications";
import { SearchSidebar } from "../search/components/search-sidebar";
import type { SearchResult } from "../search/types";
import { ThreadSidebar } from "../threads/thread-sidebar";
import type { TrackingSection } from "../time-tracking/components/tracking-settings";
import { StartupPrompt } from "../desktop/startup/startup-prompt";
import { ChannelSidebar } from "./components/channel-sidebar";
import { PhoneNavigation } from "./components/phone-navigation";
import { ManagementDialog } from "./components/management-dialog";
import { WorkspaceRail } from "./components/workspace-rail";
import { MentionContext } from "../notes/mention-context";
import { useAllChannels } from "./hooks/use-all-channels";
import { useChannelNavigation } from "./hooks/use-channel-navigation";
import { useSidebarSwipe } from "./hooks/use-sidebar-swipe";
import {
  useWorkspaceChannels,
  useWorkspaceNavigation,
} from "./hooks/use-workspace-navigation";
import type {
  NoteTarget,
  WorkspaceShell as ShellContext,
  WritingPanel,
} from "./shell-context";
import type { Channel, ManagementAction, Workspace } from "./types";
import type { Section as SettingsSection } from "../settings/components/settings-dialog";

/** Sections the phone app sends people to with `?settings=`, since it leaves them to the web. */
const LINKED_SETTINGS: readonly SettingsSection[] = [
  "templates",
  "ai",
  "ai-prompts",
  "ai-history",
  "nutrition",
  "finance",
  "saved-meals",
  "backups",
  "devices",
  "notifications",
  "tracking",
];

const SettingsWorkspace = lazy(() =>
  import("../settings/components/settings-workspace").then((module) => ({
    default: module.SettingsWorkspace,
  })),
);
const SettingsDialog = lazy(() =>
  import("../settings/components/settings-dialog").then((module) => ({
    default: module.SettingsDialog,
  })),
);
const ChannelSchedulingDialog = lazy(() =>
  import("../publishing/channel-scheduling-dialog").then((module) => ({
    default: module.ChannelSchedulingDialog,
  })),
);

function linkedTargetNote(pathname: string, search: string) {
  const id = new URLSearchParams(search).get("note");
  return id ? { channelId: pathname.split("/").at(-1) ?? "", id } : null;
}

function linkedWriting(pathname: string, search: string): WritingPanel | null {
  const channelId = /^\/w\/[^/]+\/c\/([^/]+)$/.exec(pathname)?.[1];
  if (!channelId) return null;
  const params = new URLSearchParams(search);
  const entry = params.get("entry");
  if (entry) return { kind: "journal", id: entry, channelId };
  const thread = params.get("thread");
  return thread
    ? {
        kind: "thread",
        id: thread,
        targetId: params.get("reply") ?? undefined,
        channelId,
      }
    : null;
}

/** Layout around every signed-in page: navigation, search, panels and dialogs. */
export function WorkspaceShell({
  settingsPath,
}: {
  settingsPath: string | null;
}) {
  const assistant = useAssistant();
  const mobileLayout = useMobileLayout();
  const phone = isAndroidPilot && mobileLayout;
  useLiveUpdates();
  const offline = usePilotOffline();
  useOutboxSender();
  useNotifications();
  const navigate = useNavigate();
  const location = useLocation();
  const navigation = useWorkspaceNavigation();
  const allChannels = useAllChannels();
  const channelNavigation = useChannelNavigation();
  const cancelChannelNavigation = channelNavigation.cancel;
  const initialPageReady =
    !navigation.isLoading &&
    (navigation.isHome ||
      navigation.isSchedule ||
      navigation.isHabits ||
      navigation.isNutrition ||
      navigation.isFinance ||
      Boolean(navigation.channel) ||
      !navigation.workspaces.length ||
      Boolean(navigation.workspace && !navigation.channels.length));
  useEffect(() => {
    if (initialPageReady || navigation.error) finishStartup();
  }, [initialPageReady, navigation.error]);

  const [pendingSettingsNavigation, setPendingSettingsNavigation] = useState<
    (() => void) | null
  >(null);
  const desktopSettings = Boolean(settingsPath) && !mobileLayout;
  function guardSettingsNavigation(action: () => void) {
    const event = new Event("noted:before-settings-navigation", {
      cancelable: true,
    });
    if (window.dispatchEvent(event)) action();
    else setPendingSettingsNavigation(() => action);
  }
  const [management, setManagement] = useState<ManagementAction | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [templateSettings, setTemplateSettings] = useState(false);
  const [aiSettings, setAiSettings] = useState(false);
  const [linkedSettings, setLinkedSettings] = useState<SettingsSection | null>(
    null,
  );
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const requested = params.get("settings");
    if (!requested) return;
    params.delete("settings");
    navigate(
      { pathname: location.pathname, search: params.toString() },
      { replace: true },
    );
    const section = LINKED_SETTINGS.find((value) => value === requested);
    if (!section) return;
    setLinkedSettings(section);
    setTrackingSection(section === "tracking" ? "schedule" : null);
    setSettingsOpen(true);
  }, [location.pathname, location.search, navigate]);
  useEffect(() => {
    const openAi = () => {
      setAiSettings(true);
      setSettingsOpen(true);
    };
    window.addEventListener("noted:ai-settings", openAi);
    return () => window.removeEventListener("noted:ai-settings", openAi);
  }, []);
  useEffect(() => {
    function openTemplates(event: Event) {
      const kind = (event as CustomEvent<string>).detail;
      setTemplateSettings(kind === "notes");
      setTrackingSection(kind === "days" ? "templates" : null);
      setSettingsOpen(true);
    }
    window.addEventListener("noted:template-settings", openTemplates);
    return () =>
      window.removeEventListener("noted:template-settings", openTemplates);
  }, []);
  const [trackingSection, setTrackingSection] =
    useState<TrackingSection | null>(null);
  const requestedSettings =
    linkedSettings ??
    (aiSettings
      ? "ai"
      : templateSettings
        ? "templates"
        : trackingSection
          ? "tracking"
          : undefined);
  useEffect(() => {
    if (settingsOpen && !mobileLayout) {
      assistant.setOpen(false);
      navigate(`/settings/${requestedSettings ?? "appearance"}`);
      setSettingsOpen(false);
      setAiSettings(false);
      setTemplateSettings(false);
      setLinkedSettings(null);
    }
  }, [settingsOpen, requestedSettings, navigate, assistant, mobileLayout]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [channelScheduling, setChannelScheduling] = useState<{
    channel: Channel;
    tab: "messages" | "writing";
  } | null>(null);
  const [writing, setWritingPanel] = useState<WritingPanel | null>(() =>
    linkedWriting(window.location.pathname, window.location.search),
  );
  const activeWriting =
    writing?.channelId === navigation.channel?.id ? writing : null;
  const libraryParent =
    phone && typeof location.state?.phoneLibrarySearch === "string"
      ? location.state.phoneLibrarySearch
      : undefined;
  const [selectedNote, setTargetNote] =
    useState<ReturnType<typeof linkedTargetNote>>(null);
  const targetNote =
    linkedTargetNote(location.pathname, location.search) ?? selectedNote;
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const drawerOpen = mobileLayout && mobileNavigationOpen;
  const drawerOpener = useRef<HTMLElement>(null);
  const drawerDismiss = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (drawerOpen) {
      drawerDismiss.current?.focus({ preventScroll: true });
      return;
    }
    if (document.activeElement === document.body)
      drawerOpener.current?.focus({ preventScroll: true });
    drawerOpener.current = null;
  }, [drawerOpen]);
  const [browsedWorkspaceId, setBrowsedWorkspaceId] = useState<string>();
  const browsedWorkspace =
    phone && mobileNavigationOpen
      ? navigation.workspaces.find(
          (workspace) => workspace.id === browsedWorkspaceId,
        )
      : undefined;
  const browsed = useWorkspaceChannels(browsedWorkspace);
  const [trackerRequest, setTrackerRequest] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const sidebarSwipeRef = useSidebarSwipe(
    mobileNavigationOpen,
    settingsOpen ||
      Boolean(management) ||
      Boolean(channelScheduling) ||
      assistant.open ||
      searchOpen ||
      Boolean(activeWriting),
    (open) => {
      if (open) openNavigation();
      else closeNavigation();
    },
  );
  useAndroidBackLayer(mobileNavigationOpen, () => closeNavigation());
  useAndroidBackLayer(searchOpen, () => closeSearch());
  useAndroidBackLayer(Boolean(activeWriting), closeWriting);
  useAndroidRouteBack(phone, backFromPage);
  useEffect(() => syncAndroidRoute(location.pathname), [location.pathname]);
  useEffect(() => {
    if (!phone) return;
    const panel = linkedWriting(location.pathname, location.search);
    if (!panel) return;
    setWritingPanel(panel);
    setSearchOpen(false);
    setMobileNavigationOpen(false);
  }, [phone, location.key, location.pathname, location.search]);
  useEffect(() => {
    if (
      location.pathname === "/nutrition" &&
      location.search.includes("setup=1")
    )
      setSettingsOpen(false);
  }, [location.pathname, location.search]);
  useEffect(() => {
    if (!new URLSearchParams(location.search).get("prompt")) return;
    setTrackerRequest((value) => value + 1);
    setSettingsOpen(false);
    setSearchOpen(false);
    setWritingPanel(null);
    if (isMobileLayout() && !phone) setMobileNavigationOpen(true);
  }, [location.key, location.search, phone]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch();
      }
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing
      ) {
        cancelChannelNavigation();
        setMobileNavigationOpen(false);
        setSearchOpen(false);
        setWritingPanel(null);
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [cancelChannelNavigation]);

  function setWriting(panel: WritingPanel | null) {
    if (panel) setSearchOpen(false);
    setWritingPanel(panel);
  }

  function replaceChannelSearch(search: string) {
    navigate({ pathname: window.location.pathname, search }, { replace: true });
  }

  function closeWriting() {
    setWritingPanel(null);
    if (!phone) return;
    if (libraryParent !== undefined) {
      replaceChannelSearch(libraryParent);
    } else {
      const params = new URLSearchParams(location.search);
      if (!params.has("thread") && !params.has("entry")) return;
      params.delete("thread");
      params.delete("reply");
      params.delete("entry");
      replaceChannelSearch(params.toString());
    }
  }

  function backFromPage() {
    cancelChannelNavigation();
    const { pathname, search } = window.location;
    if (/^\/(?:home\/?)?$/i.test(pathname)) return false;
    const params = new URLSearchParams(search);
    if (
      libraryParent !== undefined &&
      pathname === location.pathname &&
      search === location.search
    ) {
      replaceChannelSearch(libraryParent);
    } else if (
      pathname.startsWith("/w/") &&
      (params.get("view") === "files" || params.has("note"))
    ) {
      if (params.get("view") === "files") params.delete("view");
      else params.delete("note");
      params.delete("write");
      setTargetNote(null);
      replaceChannelSearch(params.toString());
    } else {
      setTargetNote(null);
      setWritingPanel(null);
      navigate("/", { replace: true });
    }
    return true;
  }

  function openSearch() {
    setSearchOpen(true);
    setWritingPanel(null);
    searchInputRef.current?.focus();
  }

  function closeSearch() {
    cancelChannelNavigation();
    setSearchOpen(false);
  }

  function closeNavigation() {
    cancelChannelNavigation();
    setMobileNavigationOpen(false);
  }

  function openNavigation() {
    if (!drawerOpen) {
      const active = document.activeElement;
      drawerOpener.current =
        active instanceof HTMLElement && active.matches(".mobile-menu")
          ? active
          : null;
    }
    setBrowsedWorkspaceId(undefined);
    setMobileNavigationOpen(true);
  }

  function openPage(path: string, state?: { phoneLibrarySearch: string }) {
    cancelChannelNavigation();
    navigate(path, { replace: isAndroidApp() && !navigation.isHome, state });
    setMobileNavigationOpen(false);
    setSearchOpen(false);
    setWritingPanel(null);
  }

  function openChannel(workspaceId: string, channelId: string, write = false) {
    if (
      phone &&
      mobileNavigationOpen &&
      !write &&
      navigation.channel?.id === channelId
    ) {
      closeNavigation();
      return;
    }
    void channelNavigation.open({ workspaceId, channelId }, () => {
      openPage(`/w/${workspaceId}/c/${channelId}${write ? "?write=1" : ""}`);
      setTargetNote(null);
    });
  }

  function openNote({
    workspaceId,
    channelId,
    noteId,
    threadId,
    replyId,
    returnToFiles,
  }: NoteTarget) {
    void channelNavigation.open(
      { workspaceId, channelId, noteId, threadId, replyId },
      () => {
        const path = `/w/${workspaceId}/c/${channelId}`;
        const fromLibrary =
          phone &&
          returnToFiles &&
          location.pathname === path &&
          new URLSearchParams(location.search).get("view") === "files";
        openPage(
          `${path}?note=${noteId}`,
          fromLibrary ? { phoneLibrarySearch: location.search } : undefined,
        );
        setTargetNote(null);
        if (threadId)
          setWriting({
            kind: "thread",
            id: threadId,
            targetId: replyId,
            channelId,
          });
      },
    );
  }

  function openTracking(tab: TrackingSection | null) {
    setTemplateSettings(false);
    setAiSettings(false);
    setLinkedSettings(null);
    cancelChannelNavigation();
    setTrackingSection(tab);
    setSettingsOpen(true);
    setMobileNavigationOpen(false);
  }

  function selectWorkspace(workspace: Workspace) {
    void channelNavigation.open({ workspaceId: workspace.id }, (channel) => {
      openPage(
        channel ? `/w/${workspace.id}/c/${channel.id}` : `/w/${workspace.id}`,
      );
      setTargetNote(null);
    });
  }

  function selectResult(result: SearchResult) {
    const journal = result.kind === "journal";
    const note = !journal && result.kind !== "document";
    void channelNavigation.open(
      {
        workspaceId: result.workspace_id,
        channelId: result.channel_id,
        noteId: note ? (result.thread_root_id ?? result.id) : undefined,
        journalEntryId: journal ? result.id : undefined,
        threadId: result.thread_root_id ?? undefined,
        replyId: result.thread_root_id ? result.id : undefined,
      },
      () => showResult(result),
    );
  }

  function showResult(result: SearchResult) {
    cancelChannelNavigation();
    navigate(`/w/${result.workspace_id}/c/${result.channel_id}`);
    const channelId = result.channel_id;
    if (result.kind === "journal") {
      setWriting({ kind: "journal", id: result.id, channelId });
      setTargetNote(null);
    } else if (result.kind === "document") {
      setWriting(null);
      setTargetNote(null);
      setSearchOpen(false);
    } else {
      const root = result.thread_root_id;
      setTargetNote({ channelId, id: root ?? result.id });
      setWriting(
        root
          ? { kind: "thread", id: root, targetId: result.id, channelId }
          : null,
      );
    }
    if (isMobileLayout()) setSearchOpen(false);
  }

  const shell: ShellContext = {
    navigation,
    channelNavigation,
    writing,
    setWriting,
    targetNote,
    clearTargetNote: () => setTargetNote(null),
    searchOpen,
    openPage,
    openChannel,
    openNote,
    openNavigation,
    openSearch,
    openTracking,
    manage: setManagement,
    scheduleChannel: (channel, tab) => setChannelScheduling({ channel, tab }),
  };
  const mentions = {
    channels: allChannels ?? [],
    workspaces: navigation.workspaces,
    open: (channel: Channel) => openChannel(channel.workspace_id, channel.id),
  };

  return (
    <MentionContext.Provider value={mentions}>
      <div
        ref={sidebarSwipeRef}
        className={`app-shell ${desktopSettings ? "settings-active" : ""} ${!desktopSettings && assistant.open ? "assistant-open" : ""} ${mobileNavigationOpen ? "mobile-nav-open" : ""} ${!desktopSettings && searchOpen ? "search-open" : ""} ${!desktopSettings && activeWriting ? "writing-open" : ""}`}
      >
        {mobileNavigationOpen && (
          <button
            ref={drawerDismiss}
            className="mobile-scrim"
            aria-label="Close navigation"
            onClick={closeNavigation}
          />
        )}

        <WorkspaceRail
          workspaces={navigation.workspaces}
          selectedId={(browsedWorkspace ?? navigation.workspace)?.id}
          pendingId={channelNavigation.pending?.workspaceId}
          onSelect={(workspace) => {
            if (phone && mobileNavigationOpen) {
              cancelChannelNavigation();
              setBrowsedWorkspaceId(
                workspace.id === navigation.workspace?.id
                  ? undefined
                  : workspace.id,
              );
            } else guardSettingsNavigation(() => selectWorkspace(workspace));
          }}
          onCreate={() => setManagement({ kind: "workspace" })}
          onManage={setManagement}
          onSettings={() => {
            if (!desktopSettings) openTracking(null);
          }}
          settingsActive={desktopSettings}
        />
        <ChannelSidebar
          workspace={browsedWorkspace ?? navigation.workspace}
          categories={
            browsedWorkspace
              ? (browsed.categories.data ?? [])
              : navigation.categories
          }
          channels={
            browsedWorkspace
              ? (browsed.channels.data ?? [])
              : navigation.channels
          }
          selectedChannelId={navigation.channel?.id}
          pendingChannelId={channelNavigation.pending?.channelId}
          isLoading={
            browsedWorkspace
              ? browsed.categories.isPending || browsed.channels.isPending
              : navigation.isLoading || navigation.isCategoriesLoading
          }
          error={
            browsedWorkspace
              ? (browsed.categories.error ?? browsed.channels.error)
              : navigation.error
          }
          onRetry={() => {
            if (!browsedWorkspace) navigation.retry();
            else {
              void browsed.categories.refetch();
              void browsed.channels.refetch();
            }
          }}
          onSelect={(channel) => openChannel(channel.workspace_id, channel.id)}
          onManage={setManagement}
          scheduleActive={navigation.isSchedule}
          habitsActive={navigation.isHabits}
          onHabits={() => openPage("/habits")}
          nutritionActive={navigation.isNutrition}
          onNutrition={() => openPage("/nutrition")}
          financeActive={navigation.isFinance}
          onFinance={() => openPage("/finance")}
          homeActive={navigation.isHome}
          onHome={() => openPage("/")}
          workspaces={navigation.workspaces}
          onSchedule={() => openPage("/schedule")}
          onTrackingSettings={() => openTracking("activities")}
          trackerRequest={trackerRequest}
          hideTracker={phone && navigation.isHome}
        />

        {desktopSettings && (
          <Suspense fallback={null}>
            <SettingsWorkspace
              path={settingsPath!}
              trackingSection={trackingSection ?? undefined}
              onNavigate={(section) =>
                guardSettingsNavigation(() => {
                  setTrackingSection(null);
                  navigate(`/settings/${section}`);
                })
              }
              onClose={() =>
                guardSettingsNavigation(() =>
                  navigate(
                    `${location.pathname}${location.search}${location.hash}`,
                  ),
                )
              }
            />
          </Suspense>
        )}
        <main
          className={`main-panel ${desktopSettings ? "saved-page" : ""}`}
          inert={
            desktopSettings ||
            drawerOpen ||
            (phone && !!activeWriting) ||
            undefined
          }
        >
          {offline && (
            <p className="pilot-offline-notice" role="status">
              Offline. Showing saved content.
            </p>
          )}
          <NotificationPrompt />
          <Suspense fallback={null}>
            <Outlet context={shell} />
          </Suspense>
          {phone && !activeWriting && !searchOpen && !settingsOpen && (
            <PhoneNavigation active={location.pathname} openPage={openPage} />
          )}
        </main>

        {!desktopSettings &&
          activeWriting &&
          navigation.channel &&
          (activeWriting.kind === "thread" ? (
            <ThreadSidebar
              key={`${activeWriting.id}-${activeWriting.targetId ?? "latest"}`}
              rootId={activeWriting.id}
              targetId={activeWriting.targetId}
              onReturnToLatest={() =>
                setWritingPanel({ ...activeWriting, targetId: undefined })
              }
              channel={navigation.channel}
              onClose={closeWriting}
            />
          ) : (
            <JournalSidebar
              key={activeWriting.id}
              entryId={activeWriting.id}
              onOpenEntry={(id) =>
                setWritingPanel({ ...activeWriting, id, editing: false })
              }
              editing={activeWriting.editing ?? false}
              onClose={closeWriting}
            />
          ))}

        {management && (
          <ManagementDialog
            key={`${management.kind}-${management.item?.id ?? "new"}-${management.deleting}`}
            action={management}
            categories={navigation.categories}
            onClose={() => setManagement(null)}
          />
        )}
        {!desktopSettings && searchOpen && (
          <SearchSidebar
            inputRef={searchInputRef}
            query={searchQuery}
            workspaces={navigation.workspaces}
            onQueryChange={setSearchQuery}
            onClose={closeSearch}
            onSelect={selectResult}
          />
        )}
        <ConfirmDialog
          open={pendingSettingsNavigation !== null}
          title={
            phone
              ? "Discard unsaved changes?"
              : "Discard unsaved template changes?"
          }
          description={
            phone
              ? "Your saved settings will stay as they were."
              : "Your saved template will stay as it was."
          }
          keepLabel="Keep editing"
          confirmLabel="Discard changes"
          onClose={() => setPendingSettingsNavigation(null)}
          onConfirm={() => {
            const action = pendingSettingsNavigation;
            setPendingSettingsNavigation(null);
            action?.();
          }}
        />
        <StartupPrompt />
        <Suspense fallback={null}>
          {channelScheduling && (
            <ChannelSchedulingDialog
              channel={channelScheduling.channel}
              initialTab={channelScheduling.tab}
              onClose={() => setChannelScheduling(null)}
            />
          )}
          {mobileLayout && (settingsOpen || settingsPath) && (
            <SettingsDialog
              phone={phone}
              guardNavigation={guardSettingsNavigation}
              initialTab={
                (settingsPath?.split("/")[2] as SettingsSection | undefined) ??
                requestedSettings
              }
              trackingSection={trackingSection ?? undefined}
              onClose={() => {
                if (settingsPath)
                  navigate(`${location.pathname}${location.search}`);
                setSettingsOpen(false);
                setAiSettings(false);
                setTemplateSettings(false);
                setLinkedSettings(null);
                setTrackingSection(null);
              }}
            />
          )}
        </Suspense>
      </div>
    </MentionContext.Provider>
  );
}
