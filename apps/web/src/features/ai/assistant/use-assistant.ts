import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { request, ApiError } from "../../../lib/http";
import { useTracking } from "../../time-tracking/use-tracking";
import { addDays, zonedParts, wallTime } from "../../schedule/dates";
import { scheduleApi } from "../../schedule/api";
import { findGap, proposalConflicts } from "../calendar/plans";
import type { PreviewPlan } from "../calendar/types";
import { aiApi, runAi, type AiSource } from "../api";
import { nutritionApi, photoUrl } from "../../nutrition/api";
import { notesApi } from "../../notes/api";
import type {
  AssistantProposal,
  AttachedMessages,
  ChatSummary,
  ChatTurn,
  ActionResult,
} from "./types";
import type { CalendarScope } from "../calendar/types";
import type { PlanFields } from "../../schedule/types";

export interface AttachedPicture {
  key: string;
  id: string | null;
  preview: string;
}

const MAX_PICTURES = 4;
const hasChanges = (proposal: AssistantProposal | null | undefined) =>
  Boolean(
    proposal &&
      (proposal.habits?.length ?? 0) +
        (proposal.finance?.length ?? 0) +
        (proposal.plans?.length ?? 0) +
        (proposal.meals?.length ?? 0) +
        (proposal.rewrites?.length ?? 0) +
        (proposal.posts?.length ?? 0) +
        (proposal.deletions?.length ?? 0),
  );
const allSelected = (proposal: AssistantProposal) =>
  new Set([
    ...(proposal.finance ?? []).map((_, i) => `finance-${i}`),
    ...proposal.habits.map((_, i) => `habit-${i}`),
    ...proposal.plans.map((_, i) => `plan-${i}`),
    ...proposal.meals.map((_, i) => `meal-${i}`),
    ...(proposal.rewrites ?? []).map((_, i) => `rewrite-${i}`),
    ...(proposal.posts ?? []).map((_, i) => `post-${i}`),
    ...(proposal.deletions ?? []).map((_, i) => `delete-${i}`),
  ]);
const normalized = (proposal: AssistantProposal) => ({
  ...proposal,
  habits: Array.isArray(proposal.habits) ? proposal.habits : [],
  plans: Array.isArray(proposal.plans) ? proposal.plans : [],
  meals: Array.isArray(proposal.meals) ? proposal.meals : [],
  finance: Array.isArray(proposal.finance) ? proposal.finance : [],
  rewrites: Array.isArray(proposal.rewrites) ? proposal.rewrites : [],
  posts: Array.isArray(proposal.posts) ? proposal.posts : [],
  deletions: Array.isArray(proposal.deletions) ? proposal.deletions : [],
});

/** Opens the assistant with messages attached, from anywhere in the app. */
export function askAboutMessages(detail: AttachedMessages) {
  window.dispatchEvent(new CustomEvent("noted:assistant-attach", { detail }));
}

export function useSharedAssistant() {
  const client = useQueryClient();
  const owner = client.getQueryData<{ id: string }>(["session"]);
  const storageKey = owner ? `noted.assistant-draft:${owner.id}` : null;
  const [saved] = useState(() => {
    try {
      return storageKey
        ? JSON.parse(localStorage.getItem(storageKey) || "null")
        : null;
    } catch {
      return null;
    }
  });
  const tracking = useTracking();
  const status = useQuery({ queryKey: ["ai-status"], queryFn: aiApi.status });
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState<string>(saved?.prompt ?? "");
  const [turns, setTurns] = useState<ChatTurn[]>(saved?.turns ?? []);
  const [chatId, setChatId] = useState<string | null>(saved?.chatId ?? null);
  const [turnId, setTurnId] = useState<string | null>(saved?.turnId ?? null);
  const [pictures, setPictures] = useState<AttachedPicture[]>(() =>
    (saved?.pictures ?? [])
      .filter((item: AttachedPicture) => item.id)
      .map((item: AttachedPicture) => ({
        ...item,
        preview: photoUrl(item.id!),
      })),
  );
  const [loadingChat, setLoadingChat] = useState(false);
  const [attached, setAttached] = useState<AttachedMessages | null>(
    saved?.attached ?? null,
  );
  const [streaming, setStreaming] = useState<string | null>(null);
  // The text each message had when it was attached, to apply rewrites safely and undo them.
  const originals = useRef(new Map<string, string>(saved?.originals ?? []));
  const [focusRequest, setFocusRequest] = useState(0);
  const openedDay = useRef<string | null>(saved?.day ?? null);
  const chats = useQuery({
    queryKey: ["assistant-chats"],
    queryFn: () => request<ChatSummary[]>("/ai/assistant/chats"),
    enabled: open && Boolean(status.data?.connected),
  });
  const [proposal, setProposal] = useState<AssistantProposal | null>(
    saved?.proposal ? normalized(saved.proposal) : null,
  );
  const [selected, setSelected] = useState<Set<string>>(
    new Set(saved?.selected ?? []),
  );
  const [actionResults, setActionResults] = useState<ActionResult[]>(
    saved?.actionResults ?? [],
  );
  const [recordsApplied, setRecordsApplied] = useState(
    saved?.recordsApplied ?? false,
  );
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(saved?.applied ?? false);
  const [retryPending, setRetryPending] = useState(false);
  const [error, setError] = useState("");
  const [stage, setStage] = useState("");
  const [sources, setSources] = useState<AiSource[]>(saved?.sources ?? []);
  const [scope, setScope] = useState<CalendarScope | null>(
    saved?.scope ?? null,
  );
  const abort = useRef<AbortController | null>(null);
  const attempt = useRef(saved?.attempt ?? { key: "", id: "" });
  useEffect(() => {
    if (!storageKey) return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          day: openedDay.current,
          prompt,
          turns: turns.slice(-40),
          chatId,
          turnId,
          proposal,
          selected: [...selected],
          scope,
          applied,
          actionResults,
          recordsApplied,
          attempt: attempt.current,
          attached,
          originals: [...originals.current],
          pictures,
          sources,
        }),
      );
    } catch {
      return;
    }
  }, [
    storageKey,
    prompt,
    turns,
    chatId,
    turnId,
    proposal,
    selected,
    scope,
    applied,
    actionResults,
    recordsApplied,
    attached,
    pictures,
    sources,
  ]);
  const generation = useRef(0);
  const inFlight = useRef(false);
  const cancel = useCallback(() => {
    abort.current?.abort();
    generation.current++;
    inFlight.current = false;
    setBusy(false);
    setStage("");
  }, []);
  const newChat = useCallback(() => {
    cancel();
    attempt.current = { key: "", id: "" };
    setChatId(null);
    setTurns([]);
    setProposal(null);
    setTurnId(null);
    setApplied(false);
    setSources([]);
    setStreaming(null);
    setError("");
    setAttached(null);
    setActionResults([]);
    setRecordsApplied(false);
    setLoadingChat(false);
    setSelected(new Set());
    setRetryPending(false);
    setPrompt("");
    originals.current = new Map();
    setPictures((current) => {
      current.forEach((picture) => URL.revokeObjectURL(picture.preview));
      return [];
    });
  }, [cancel]);

  const ranges = [
    ...new Map(
      (proposal?.plans ?? []).map(
        ({ fields }) => [`${fields.date}:${fields.timezone}`, fields] as const,
      ),
    ).values(),
  ];
  const boards = useQueries({
    queries: ranges.map(({ date, timezone }) => ({
      queryKey: ["schedule", "assistant", date, timezone],
      queryFn: () =>
        scheduleApi.board(
          wallTime(date, 0, timezone),
          wallTime(addDays(date, 1), 0, timezone),
        ),
      enabled: open && !applied,
    })),
  });
  const previews: PreviewPlan[] = useMemo(
    () =>
      (proposal?.plans ?? []).map((change, index) => ({
        ...change.fields,
        id: `assistant-${index}`,
        selected: selected.has(`plan-${index}`),
        notifications_enabled: change.fields.notifications_enabled ?? true,
        notification_minutes: change.fields.notification_minutes ?? null,
      })),
    [proposal, selected],
  );
  const edits = (proposal?.plans ?? []).filter(
    (change, index) => change.id && selected.has(`plan-${index}`),
  );
  const contextPlans = boards
    .flatMap((board) => board.data?.plans ?? [])
    .filter(
      (plan) =>
        !edits.some(
          (change) =>
            change.id === plan.id &&
            (change.scope !== "occurrence" ||
              change.occurrence_date === plan.occurrence_date),
        ),
    );
  const activeIds = new Set(
    (tracking.activities.data ?? [])
      .filter((item) => !item.archived)
      .map((item) => item.id),
  );
  const conflicts = new Map<string, string>();
  if (!applied) {
    for (const { date, timezone } of ranges) {
      const candidates = previews.filter(
        (plan, index) =>
          plan.selected &&
          plan.date === date &&
          proposal?.plans[index].fields.timezone === timezone,
      );
      for (const [id, reason] of proposalConflicts(
        candidates,
        contextPlans,
        {
          start: date,
          end: date,
          timezone,
          start_minute: 0,
          end_minute: 1440,
        },
        activeIds,
        Number.NEGATIVE_INFINITY,
      ))
        conflicts.set(id, reason);
    }
  }
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    const reveal = (fresh = false) => {
      const preferences = tracking.tracker.data?.preferences;
      const timezone =
        preferences?.timezone ??
        Intl.DateTimeFormat().resolvedOptions().timeZone;
      const today = zonedParts(Date.now(), timezone).date;
      const newDay = openedDay.current !== today;
      if (newDay || fresh) newChat();
      openedDay.current = today;
      if (preferences) {
        setScope((current) =>
          current && !newDay && !fresh
            ? current
            : {
                start: today,
                end: addDays(today, 6),
                timezone,
                start_minute: preferences.start_minute,
                end_minute: preferences.end_minute,
              },
        );
      } else if (newDay || fresh) setScope(null);
      setOpen(true);
    };
    const open = () => reveal();
    const attach = (event: Event) => {
      const detail = (event as CustomEvent<AttachedMessages>).detail;
      reveal(true);
      for (const note of detail.notes)
        originals.current.set(note.id, note.content);
      setAttached(detail);
      setFocusRequest((value) => value + 1);
    };
    window.addEventListener("noted:assistant-open", open);
    window.addEventListener("noted:assistant-attach", attach);
    return () => {
      window.removeEventListener("noted:assistant-open", open);
      window.removeEventListener("noted:assistant-attach", attach);
    };
  }, [tracking.tracker.data?.preferences, newChat]);
  const preview = useMemo(() => {
    const shown = new Map<string, { text: string; done: boolean }>();
    if (!proposal || applied) return shown;
    (proposal.rewrites ?? []).forEach((change, index) => {
      if (selected.has(`rewrite-${index}`))
        shown.set(change.id, { text: change.text, done: true });
    });
    return shown;
  }, [proposal, applied, selected]);
  async function openChat(id: string) {
    cancel();
    const currentGeneration = generation.current;
    attempt.current = { key: "", id: "" };
    setLoadingChat(true);
    setError("");
    try {
      const loaded = await request<(ChatTurn & { id: string })[]>(
        `/ai/assistant/chats/${id}`,
      );
      if (currentGeneration !== generation.current) return;
      setChatId(id);
      setTurns(loaded);
      const last = loaded.at(-1);
      const pending =
        last?.role === "assistant" && !last.applied && hasChanges(last.proposal)
          ? (last.proposal as AssistantProposal)
          : null;
      setProposal(pending && normalized(pending));
      setSelected(pending ? allSelected(pending) : new Set());
      setTurnId(pending ? last!.id : null);
      setApplied(false);
      setActionResults(last?.proposal?.action_results ?? []);
      setRecordsApplied(false);
      setSources(last?.role === "assistant" ? (last.sources ?? []) : []);
    } catch (error) {
      if (currentGeneration === generation.current)
        setError((error as Error).message);
    } finally {
      if (currentGeneration === generation.current) setLoadingChat(false);
    }
  }
  async function deleteChat(id: string) {
    try {
      await request<void>(`/ai/assistant/chats/${id}`, "DELETE");
      if (id === chatId) newChat();
      await client.invalidateQueries({ queryKey: ["assistant-chats"] });
    } catch (error) {
      toast.error((error as Error).message);
    }
  }
  async function addPictures(files: Iterable<File>) {
    const chosen = Array.from(files)
      .filter((file) => file.type.startsWith("image/"))
      .slice(0, MAX_PICTURES - pictures.length);
    for (const file of chosen) {
      const key = `${file.name}-${Date.now()}-${Math.random()}`;
      const preview = URL.createObjectURL(file);
      setPictures((before) => [...before, { key, id: null, preview }]);
      try {
        const saved = await nutritionApi.uploadPhoto(file);
        setPictures((before) =>
          before.map((item) =>
            item.key === key ? { ...item, id: saved.id } : item,
          ),
        );
      } catch (error) {
        URL.revokeObjectURL(preview);
        setPictures((before) => before.filter((item) => item.key !== key));
        toast.error((error as Error).message);
      }
    }
  }
  function removePicture(key: string) {
    setPictures((before) => {
      const gone = before.find((item) => item.key === key);
      if (gone) URL.revokeObjectURL(gone.preview);
      return before.filter((item) => item.key !== key);
    });
  }
  async function ask(saved?: { id: string; name: string }) {
    const pictureIds = pictures.flatMap((item) => (item.id ? [item.id] : []));
    if (
      inFlight.current ||
      applying ||
      retryPending ||
      pictures.some((item) => item.id === null) ||
      (!saved && !prompt.trim() && !pictureIds.length)
    )
      return;
    if (!status.data?.connected) {
      setError("Connect your AI provider in Settings > AI first.");
      return;
    }
    const preferences = tracking.tracker.data?.preferences;
    if (!preferences) {
      setError("Wait for your calendar preferences to load.");
      return;
    }
    const today = zonedParts(Date.now(), preferences.timezone).date;
    const nextScope = scope ?? {
      start: today,
      end: addDays(today, 6),
      timezone: preferences.timezone,
      start_minute: preferences.start_minute,
      end_minute: preferences.end_minute,
    };
    const typed = saved ? "" : prompt.trim();
    const question =
      typed ||
      saved?.name ||
      (pictureIds.length > 1 ? "Here are some pictures." : "Here's a picture.");
    const context = attached && {
      channel_id: attached.channelId,
      message_ids: attached.notes.map((note) => note.id),
      thread_root_id: attached.threadRootId ?? null,
      prompt_id: saved?.id ?? null,
    };
    // The server keeps the chat, but only this device knows how the owner edited or
    // unticked the last proposal, so that turn is sent as they left it.
    const history = turns.slice(-18).map((turn) => ({
      role: turn.role,
      content:
        turn.role === "assistant"
          ? JSON.stringify(turn.proposal ?? { explanation: turn.content })
          : turn.content,
    }));
    if (proposal && !applied && history.at(-1)?.role === "assistant") {
      history[history.length - 1] = {
        role: "assistant",
        content: JSON.stringify({
          ...proposal,
          habits: proposal.habits.filter((_, i) => selected.has(`habit-${i}`)),
          plans: proposal.plans.filter((_, i) => selected.has(`plan-${i}`)),
          meals: proposal.meals.filter((_, i) => selected.has(`meal-${i}`)),
          finance: (proposal.finance ?? []).filter((_, i) =>
            selected.has(`finance-${i}`),
          ),
          posts: (proposal.posts ?? []).filter((_, i) =>
            selected.has(`post-${i}`),
          ),
          deletions: (proposal.deletions ?? []).filter((_, i) =>
            selected.has(`delete-${i}`),
          ),
        }),
      };
    }
    const controller = new AbortController();
    attempt.current = { key: "", id: "" };
    abort.current = controller;
    const current = ++generation.current;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setStage("Thinking…");
    setSources([]);
    setProposal(null);
    setTurnId(null);
    setApplied(false);
    setStreaming(null);
    setActionResults([]);
    setRecordsApplied(false);
    setTurns((items) => [
      ...items,
      {
        role: "user",
        content: question,
        photo_ids: pictureIds,
        attached: attached && {
          channel_id: attached.channelId,
          channel_name: attached.channelName,
          message_ids: attached.notes.map((note) => note.id),
          thread_root_id: attached.threadRootId ?? null,
          prompt_name: saved?.name ?? null,
        },
      },
    ]);
    if (!saved) setPrompt("");
    setPictures([]);
    setScope(nextScope);
    const remembered: string[] = [];
    try {
      await runAi(
        {
          ...nextScope,
          any_date: true,
          instructions: saved ? "" : question,
          history,
          proposals: [],
          chat_id: chatId,
          photo_ids: pictureIds,
          context,
        } as Parameters<typeof runAi>[0],
        (event) => {
          if (current !== generation.current) return;
          if (event.type === "chat") {
            setChatId(event.chat_id);
            void client.invalidateQueries({ queryKey: ["assistant-chats"] });
          }
          if (event.type === "turn") setTurnId(event.turn_id);
          if (event.type === "explanation") {
            setStreaming(event.text);
            setStage("");
          }
          if (event.type === "memory" && event.action === "remember")
            remembered.push(event.text);
          if (event.type === "search")
            setStage(event.action === "read" ? "Reading notes…" : "Searching…");
          if (event.type === "sources") setSources(event.sources);
          if (event.type === "error") throw new Error(event.message);
          if (event.type === "done") {
            const raw = event.output as unknown as AssistantProposal;
            if (!Array.isArray(raw.habits) || !Array.isArray(raw.plans))
              throw new Error(
                "The assistant returned an incomplete proposal. Try again.",
              );
            const result = normalized(raw);
            setStreaming(null);
            setProposal(hasChanges(result) ? result : null);
            setSources(event.sources ?? []);
            setSelected(allSelected(result));
            if (result.posted) {
              void client.invalidateQueries({ queryKey: ["thread"] });
              void client.invalidateQueries({ queryKey: ["notes"] });
            }
            if (result.reply_error) setError(result.reply_error);
            setTurns((items) => [
              ...items,
              {
                role: "assistant",
                content: result.explanation,
                proposal: result,
                sources: event.sources ?? [],
                remembered: [...remembered],
              },
            ]);
          }
        },
        controller.signal,
        "/ai/assistant",
      );
    } catch (error) {
      if (!controller.signal.aborted) setError((error as Error).message);
    } finally {
      if (current === generation.current) {
        setBusy(false);
        setStage("");
        setStreaming(null);
        inFlight.current = false;
      }
    }
  }
  /** Saves the ticked rewrites as ordinary edits, so each message keeps its old text in History. */
  async function applyRewrites(
    changes: { id: string; text: string }[],
    isCurrent: () => boolean,
  ) {
    const previous = originals.current;
    const done: { id: string; before?: string; after: string }[] = [];
    for (const change of changes) {
      const before = previous.get(change.id);
      if (before === change.text) continue;
      const index =
        proposal?.rewrites?.findIndex((item) => item.id === change.id) ?? 0;
      const key = `rewrite-${index}`;
      try {
        await notesApi.update(change.id, change.text, before);
        if (isCurrent())
          setActionResults((items) => [
            ...items.filter((item) => item.key !== key),
            { key, ok: true, label: `Message ${index + 1}` },
          ]);
      } catch (error) {
        if (isCurrent())
          setActionResults((items) => [
            ...items.filter((item) => item.key !== key),
            {
              key,
              ok: false,
              error: (error as Error).message,
              label: `Message ${index + 1}`,
            },
          ]);
        throw error;
      }
      previous.set(change.id, change.text);
      done.push({ id: change.id, before, after: change.text });
    }
    if (!done.length) return 0;
    await Promise.all([
      client.invalidateQueries({ queryKey: ["notes"] }),
      client.invalidateQueries({ queryKey: ["thread"] }),
      client.invalidateQueries({ queryKey: ["search"] }),
    ]);
    const undoable = done.filter((item) => item.before !== undefined);
    toast.success(
      `Rewrote ${done.length} message${done.length === 1 ? "" : "s"}`,
      undoable.length
        ? {
            description: "The old text is in each message's History.",
            action: {
              label: "Undo",
              onClick: () =>
                void Promise.all(
                  undoable.map((item) =>
                    notesApi.update(item.id, item.before!, item.after),
                  ),
                )
                  .then(() => {
                    for (const item of undoable)
                      previous.set(item.id, item.before!);
                    return client.invalidateQueries({ queryKey: ["notes"] });
                  })
                  .catch((error: Error) => toast.error(error.message)),
            },
          }
        : undefined,
    );
    return done.length;
  }
  /** Pictures are drawn after the meals are saved, one at a time; a failure leaves the meal as it is. */
  async function makePictures(ids: string[]) {
    for (const id of ids) {
      try {
        await request(`/ai/nutrition/meals/${id}/picture`, "POST");
        await client.invalidateQueries({ queryKey: ["nutrition"] });
      } catch (error) {
        toast.error((error as Error).message);
        return;
      }
    }
  }
  async function apply(confirmed = false) {
    if (
      !proposal ||
      !scope ||
      applying ||
      !selected.size ||
      (conflicts.size && !retryPending)
    )
      return;
    const rewrites = (proposal.rewrites ?? []).filter((_, i) =>
      selected.has(`rewrite-${i}`),
    );
    const body = {
      ...scope,
      any_date: true,
      explanation: proposal.explanation,
      habits: proposal.habits.filter((_, i) => selected.has(`habit-${i}`)),
      plans: proposal.plans.filter((_, i) => selected.has(`plan-${i}`)),
      meals: proposal.meals.filter((_, i) => selected.has(`meal-${i}`)),
      finance: (proposal.finance ?? []).filter((_, i) =>
        selected.has(`finance-${i}`),
      ),
      confirmed_finance: confirmed,
    };
    const posts = (proposal.posts ?? [])
      .map((item, i) => ({ ...item, key: `post-${i}` }))
      .filter((item) => selected.has(item.key));
    const deletions = (proposal.deletions ?? [])
      .map((item, i) => ({ ...item, key: `delete-${i}` }))
      .filter((item) => selected.has(item.key));
    const records =
      body.habits.length +
      body.plans.length +
      body.meals.length +
      body.finance.length;
    const key = JSON.stringify({ body, posts, deletions });
    if (attempt.current.key !== key)
      attempt.current = { key, id: crypto.randomUUID() };
    const requestId = attempt.current.id;
    const chatGeneration = generation.current;
    const isCurrent = () => generation.current === chatGeneration;
    setApplying(true);
    setError("");
    try {
      if (rewrites.length && !recordsApplied)
        await applyRewrites(rewrites, isCurrent);
      const saved =
        !recordsApplied &&
        (records || (turnId && !posts.length && !deletions.length))
          ? await request<{ pictures?: string[] }>(
              "/ai/assistant/apply",
              "POST",
              {
                ...body,
                request_id: requestId,
                turn_id: posts.length || deletions.length ? null : turnId,
              },
            )
          : {};
      if (isCurrent()) setRecordsApplied(true);
      if (posts.length || deletions.length) {
        const outcome = await request<{ results: ActionResult[] }>(
          "/ai/assistant/apply-actions",
          "POST",
          {
            posts,
            deletions,
            confirmed,
            request_id: requestId,
            turn_id: turnId,
          },
        );
        if (isCurrent())
          setActionResults((items) => [
            ...items.filter((item) => item.key.startsWith("rewrite-")),
            ...outcome.results,
          ]);
        if (isCurrent())
          setTurns((items) =>
            items.map((item, index) =>
              index === items.length - 1
                ? {
                    ...item,
                    proposal: {
                      ...item.proposal!,
                      action_results: outcome.results,
                    },
                  }
                : item,
            ),
          );
        await Promise.all(
          [
            "notes",
            "journals",
            "schedule",
            "schedule-plan",
            "habits",
            "nutrition",
          ].map((key) => client.invalidateQueries({ queryKey: [key] })),
        );
        if (outcome.results.some((item) => !item.ok)) {
          if (isCurrent()) {
            setError(
              `${outcome.results.filter((item) => item.ok).length} actions completed. Review the failed actions below.`,
            );
            setRetryPending(true);
          }
          return;
        }
      }
      if (isCurrent()) {
        setApplied(true);
        setTurns((items) =>
          items.map((item, index) =>
            index === items.length - 1 && item.role === "assistant"
              ? { ...item, applied: true }
              : item,
          ),
        );
        setRetryPending(false);
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: ["habits"] }),
        client.invalidateQueries({ queryKey: ["schedule"] }),
        client.invalidateQueries({ queryKey: ["schedule-plan"] }),
        client.invalidateQueries({ queryKey: ["nutrition"] }),
        client.invalidateQueries({ queryKey: ["finance"] }),
        client.invalidateQueries({ queryKey: ["notes"] }),
        client.invalidateQueries({ queryKey: ["journals"] }),
        client.invalidateQueries({ queryKey: ["search"] }),
      ]);
      if (records) toast.success("Changes applied");
      void makePictures(saved.pictures ?? []);
    } catch (error) {
      if (isCurrent()) {
        setError(
          `${rewrites.length ? "Any completed rewrites remain saved. " : ""}${(error as Error).message}`,
        );
        setRetryPending(!(error instanceof ApiError) || error.status >= 500);
      } else toast.error((error as Error).message);
    } finally {
      await Promise.all(
        ["notes", "thread", "journals", "schedule", "nutrition", "habits"].map(
          (key) => client.invalidateQueries({ queryKey: [key] }),
        ),
      );
      setApplying(false);
    }
  }
  return {
    open,
    setOpen,
    prompt,
    setPrompt,
    turns,
    chatId,
    chats: chats.data ?? [],
    loadingChat,
    openChat: (id: string) => void openChat(id),
    newChat,
    deleteChat: (id: string) => void deleteChat(id),
    attached,
    detach: () => setAttached(null),
    originalOf: (id: string) => originals.current.get(id),
    streaming,
    preview,
    focusRequest,
    putDraft: (text: string) => {
      if (!attached) return;
      window.dispatchEvent(
        new CustomEvent("noted:assistant-draft", {
          detail: {
            channelId: attached.channelId,
            threadRootId: attached.threadRootId ?? null,
            text,
          },
        }),
      );
      toast.success(
        attached.threadRootId
          ? "Put in the thread's reply box"
          : `Put in #${attached.channelName}'s message box`,
      );
    },
    pictures,
    addPictures: (files: Iterable<File>) => void addPictures(files),
    removePicture,
    maxPictures: MAX_PICTURES,
    proposal,
    selected,
    setSelected,
    busy,
    applying,
    recordsApplied,
    actionResults,
    changeDeletion: (
      index: number,
      change: Partial<NonNullable<AssistantProposal["deletions"]>[number]>,
    ) => {
      setProposal(
        (current) =>
          current && {
            ...current,
            deletions: (current.deletions ?? []).map((item, i) =>
              i === index ? { ...item, ...change } : item,
            ),
          },
      );
    },
    applied,
    retryPending,
    error,
    stage,
    sources,
    scope,
    ask,
    cancel,
    apply,
    connected: status.data?.connected,
    conflicts,
    findGap: (index: number) => {
      if (
        !scope ||
        !previews[index] ||
        retryPending ||
        busy ||
        applying ||
        applied
      )
        return;
      const gap = findGap(
        previews[index],
        previews.filter((item) => item.selected),
        contextPlans,
        {
          ...scope,
          start: previews[index].date,
          end: previews[index].date,
          timezone: proposal!.plans[index].fields.timezone,
        },
        Number.NEGATIVE_INFINITY,
      );
      if (!gap) {
        setError("No free gap in the selected hours. Choose another day.");
        return;
      }
      setProposal(
        (current) =>
          current && {
            ...current,
            plans: current.plans.map((plan, i) =>
              i === index
                ? {
                    ...plan,
                    fields: {
                      ...plan.fields,
                      start_minute: gap.start_minute,
                      end_minute: gap.end_minute,
                    },
                  }
                : plan,
            ),
          },
      );
    },
    changePlan: (index: number, fields: Partial<PlanFields>) => {
      if (busy || applying || applied || retryPending) return;
      setProposal(
        (current) =>
          current && {
            ...current,
            plans: current.plans.map((plan, i) =>
              i === index
                ? { ...plan, fields: { ...plan.fields, ...fields } }
                : plan,
            ),
          },
      );
    },
  };
}
