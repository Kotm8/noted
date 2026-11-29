import { Activity, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { TabList } from "../../../components/ui/tab-list";
import { isAndroidPilot } from "../../../lib/android-pilot";
import { useMobileLayout } from "../../../lib/layout";
import { ChannelLibrary } from "../../notes/library/channel-library";
import { JournalList } from "../../journals/journal-list";
import { NotesTimeline } from "../../notes/components/notes-timeline";
import { DocumentPage } from "../../notes/documents/document-page";
import { WritingPromptBanner } from "../../publishing/writing-prompt-banner";
import { NudgeBanner } from "../../writing-nudges/nudge-banner";
import { ChannelHeader } from "../components/channel-header";
import { WorkspaceEmpty } from "../components/workspace-empty";
import { useWorkspaceShell } from "../shell-context";
import type { Channel } from "../types";

const channelViews = [
  { value: "messages", label: "Messages" },
  { value: "files", label: "Files & links" },
] as const;

export function ChannelRoute() {
  const [params, setParams] = useSearchParams();
  const mobile = useMobileLayout();
  const phone = mobile && isAndroidPilot;
  const shell = useWorkspaceShell();
  const { workspace, channel, isLoading } = shell.navigation;
  const files = params.get("view") === "files";
  const hasTabs =
    channel && !["document", "journal"].includes(channel.kind ?? "note");
  function setFiles(open: boolean) {
    setParams(
      (current) => {
        if (open) current.set("view", "files");
        else current.delete("view");
        if (phone) current.delete("write");
        return current;
      },
      { replace: true },
    );
  }
  const library = channel && (
    <ChannelLibrary
      channelId={channel.id}
      onOpen={(id, root) => {
        shell.openNote({
          workspaceId: channel.workspace_id,
          channelId: channel.id,
          noteId: root ?? id,
          threadId: root ?? undefined,
          replyId: root ? id : undefined,
          returnToFiles: true,
        });
      }}
    />
  );
  const messages = channel ? (
    <ChannelContent channel={channel} />
  ) : (
    <WorkspaceEmpty
      workspace={workspace}
      isLoading={isLoading}
      onManage={shell.manage}
    />
  );
  const view = files && library ? library : messages;
  return (
    <>
      <ChannelHeader
        workspace={workspace}
        channel={channel}
        onOpenNavigation={shell.openNavigation}
        onManage={shell.manage}
        onScheduling={(tab) => channel && shell.scheduleChannel(channel, tab)}
        searchOpen={shell.searchOpen}
        onOpenSearch={shell.openSearch}
      />
      {hasTabs && (
        <TabList
          id="channel"
          className="channel-views"
          label="Channel view"
          options={channelViews}
          selected={files ? "files" : "messages"}
          onSelect={(tab) => setFiles(tab === "files")}
        />
      )}
      {channel && !files && <WritingPromptBanner channelId={channel.id} />}
      {channel && <NudgeBanner channelId={channel.id} />}
      {hasTabs && phone && channel ? (
        <PhoneChannelPanels
          key={channel.id}
          files={files}
          messages={messages}
          library={library}
        />
      ) : hasTabs ? (
        <div
          className="channel-view-panel"
          role="tabpanel"
          aria-labelledby={files ? "channel-files-tab" : "channel-messages-tab"}
        >
          {view}
        </div>
      ) : (
        view
      )}
    </>
  );
}

function PhoneChannelPanels({
  files,
  messages,
  library,
}: {
  files: boolean;
  messages: ReactNode;
  library: ReactNode;
}) {
  const active = files ? "files" : "messages";
  const [visited, setVisited] = useState({ files, messages: !files });
  if (!visited[active]) setVisited({ ...visited, [active]: true });

  return (
    <>
      {visited.messages && (
        <Activity mode={files ? "hidden" : "visible"}>
          <div
            className="channel-view-panel"
            role="tabpanel"
            aria-labelledby="channel-messages-tab"
          >
            {messages}
          </div>
        </Activity>
      )}
      {visited.files && (
        <Activity mode={files ? "visible" : "hidden"}>
          <div
            className="channel-view-panel"
            role="tabpanel"
            aria-labelledby="channel-files-tab"
          >
            {library}
          </div>
        </Activity>
      )}
    </>
  );
}

function ChannelContent({ channel }: { channel: Channel }) {
  const shell = useWorkspaceShell();
  const navigate = useNavigate();
  const writing =
    shell.writing?.channelId === channel.id ? shell.writing : null;

  if (channel.kind === "document")
    return <DocumentPage key={channel.id} channel={channel} />;

  if (channel.kind === "journal")
    return (
      <JournalList
        key={channel.id}
        channel={channel}
        selectedId={writing?.kind === "journal" ? writing.id : undefined}
        onSelect={(id, editing = false) =>
          shell.setWriting({
            kind: "journal",
            id,
            channelId: channel.id,
            editing,
          })
        }
      />
    );

  const targetId =
    shell.targetNote?.channelId === channel.id
      ? shell.targetNote.id
      : undefined;
  return (
    <NotesTimeline
      key={`${channel.id}-${targetId ?? "latest"}`}
      channel={channel}
      onOpenThread={(id) =>
        shell.setWriting({ kind: "thread", id, channelId: channel.id })
      }
      targetId={targetId}
      onReturnToLatest={() => {
        shell.clearTargetNote();
        navigate(window.location.pathname, { replace: true });
      }}
    />
  );
}
