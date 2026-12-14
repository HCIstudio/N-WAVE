import { Bot, Loader, Trash2, X } from "lucide-react";
import type { Edge, Node } from "@xyflow/react";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { addAssistantChatTurn, askAssistant, createAssistantChat, deleteAssistantChat, getAssistantStatus, listAssistantChats, type AssistantChat, type AssistantOperation, type AssistantResponse } from "../../api/assistant";
import { projectAssistantWorkflow } from "../../assistant/context";
import { logActivity } from "../../activity/activityLog";
import { getApiErrorMessage } from "../../utils/errors";

interface Props {
  workflowId: string;
  nodes: Node[]; edges: Edge[]; problems: unknown[]; generatedScript?: string; failureText?: string;
  disabled: boolean; onApply: (proposal: NonNullable<AssistantResponse["proposal"]>) => Promise<void>;
}

const inlineMarkdown = (text: string): ReactNode[] => {
  let offset = 0;
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g).filter(Boolean).map((part) => {
    const key = offset;
    offset += part.length;
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={key} className="rounded bg-accent px-1 font-mono text-xs">{part.slice(1, -1)}</code>;
    if (part.startsWith("*") && part.endsWith("*")) return <em key={key}>{part.slice(1, -1)}</em>;
    return <Fragment key={key}>{part}</Fragment>;
  });
};

const FormattedReply = ({ text }: { text: string }) => {
  let offset = 0;
  return <div className="mt-1 space-y-1.5 whitespace-pre-wrap">
    {text.split("\n").map((line) => {
      const key = offset;
      offset += line.length + 1;
      const heading = /^(#{1,3})\s+(.+)$/.exec(line);
      const bullet = /^[-*]\s+(.+)$/.exec(line);
      if (heading) return <p key={key} className="font-semibold">{inlineMarkdown(heading[2])}</p>;
      if (bullet) return <p key={key} className="pl-3 before:mr-2 before:content-['•']">{inlineMarkdown(bullet[1])}</p>;
      return line ? <p key={key}>{inlineMarkdown(line)}</p> : <div key={key} className="h-1" />;
    })}
  </div>;
};

const operationText = (operation: AssistantOperation, nodes: Node[], edges: Edge[]): string => {
  if (operation.type === "installNfCore") return `Install nf-core component ${operation.id}`;
  if (operation.type === "addNode") return `Add ${operation.definitionId} as ${operation.label || operation.ref}${operation.settings ? ` with ${JSON.stringify(operation.settings)}` : ""}`;
  if (operation.type === "updateNode") {
    const node = nodes.find((item) => item.id === operation.nodeId);
    const changes = Object.entries(operation.settings ?? {}).map(([key, value]) => `${key}: ${JSON.stringify(node?.data[key] ?? null)} → ${JSON.stringify(value)}`);
    if (operation.label !== undefined) changes.unshift(`label: ${JSON.stringify(node?.data.label ?? null)} → ${JSON.stringify(operation.label)}`);
    return `Update ${node?.data.label ?? operation.nodeId} [${operation.nodeId}]: ${changes.join("; ")}`;
  }
  if (operation.type === "removeEdge") {
    const edge = edges.find((item) => item.id === operation.edgeId);
    return edge ? `Remove connection ${operation.edgeId} (${edge.source} → ${edge.target})` : `Remove connection ${operation.edgeId}`;
  }
  return `Connect ${operation.source} [${operation.sourceHandle ?? "auto"}] to ${operation.target} [${operation.targetHandle ?? "auto"}]`;
};

const AiCompanionPanel = ({ workflowId, nodes, edges, problems, generatedScript, failureText, disabled, onApply }: Props) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const linkedChatId = searchParams.get("chat");
  const [open, setOpen] = useState(Boolean(linkedChatId));
  const [chats, setChats] = useState<AssistantChat[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(linkedChatId);
  const [historyView, setHistoryView] = useState<"history" | "archive">("history");
  const selectedChat = chats.find((chat) => chat._id === selectedId) ?? null;
  const [status, setStatus] = useState<{ available: boolean; reason?: string; model?: string }>({ available: false });
  const [question, setQuestion] = useState("");
  const [filePreviews, setFilePreviews] = useState(false);
  const [onlineDocs, setOnlineDocs] = useState(false);
  const [reply, setReply] = useState<AssistantResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!open) return;
    void getAssistantStatus().then(setStatus, () => setStatus({ available: false, reason: "The assistant status could not be read." }));
  }, [open]);
  useEffect(() => {
    if (!open) return;
    void listAssistantChats().then(setChats, () => setError("Chat history could not be loaded."));
  }, [open]);
  useEffect(() => {
    if (!linkedChatId) return;
    setOpen(true);
    setSelectedId(linkedChatId);
  }, [linkedChatId]);
  useEffect(() => {
    if (!selectedChat || selectedChat.workflowId !== workflowId) return;
    setReply(selectedChat.messages[selectedChat.messages.length - 1]?.reply ?? null);
  }, [selectedChat, workflowId]);
  const previewNames = useMemo(() => filePreviews
    ? projectAssistantWorkflow(nodes, edges, { filePreviews: true }).nodes.flatMap((node) =>
        node.files?.filter((file) => file.preview !== undefined).map((file) => file.name) ??
        (node.settings.samplesheetPreview ? [`${node.label} samplesheet`] : []))
    : [], [nodes, edges, filePreviews]);

  const submit = async (intent: "explain" | "debug" | "propose") => {
    const text = question.trim() || (intent === "propose" ? "Suggest one safe next improvement to this workflow." : "Explain this workflow in plain language.");
    setLoading(true); setError(null);
    try {
      const result = await askAssistant({ intent, question: text, workflowId,
        ...(selectedChat && !selectedChat.archived ? { chatId: selectedChat._id } : {}),
        workflow: projectAssistantWorkflow(nodes, edges, { filePreviews, generatedScript, checkProblems: problems }),
        consent: { filePreviews, onlineDocs },
        ...(intent === "debug" && failureText ? { failure: { explanation: failureText } } : {}) });
      setReply(result);
      try {
        const saved = selectedChat && selectedChat.workflowId === workflowId && !selectedChat.archived
          ? await addAssistantChatTurn(selectedChat._id, { question: text, intent, reply: result })
          : await createAssistantChat({ workflowId, title: text.slice(0, 120), question: text, intent, reply: result });
        setChats((previous) => [saved, ...previous.filter((chat) => chat._id !== saved._id)]);
        setSelectedId(saved._id);
      } catch (saveError) {
        setError(getApiErrorMessage(saveError, "The answer could not be saved to chat history."));
        setSelectedId(null);
      }
      setQuestion("");
      logActivity("assistant.requested", { intent, model: status.model ?? "local", promptVersion: result.promptVersion, outcome: "answered" });
      if (result.proposal) logActivity("assistant.proposalValidated", { valid: true, operations: result.proposal.operations.length });
    } catch (caught) {
      setError(getApiErrorMessage(caught, "The local assistant could not answer."));
      logActivity("assistant.requested", { intent, outcome: "failed" });
    } finally { setLoading(false); setFilePreviews(false); setOnlineDocs(false); }
  };
  const removeChat = async (chat: AssistantChat) => {
    try {
      await deleteAssistantChat(chat._id);
      setChats((previous) => previous.filter((item) => item._id !== chat._id));
      if (selectedId === chat._id) { setSelectedId(null); setReply(null); }
    } catch (caught) { setError(getApiErrorMessage(caught, "The chat could not be deleted.")); }
  };
  const chooseChat = (chat: AssistantChat) => {
    if (!chat.archived && chat.workflowId !== workflowId) {
      navigate(`/workflow/${encodeURIComponent(chat.workflowId)}?chat=${encodeURIComponent(chat._id)}`);
      return;
    }
    setSelectedId(chat._id);
    setReply(chat.messages[chat.messages.length - 1]?.reply ?? null);
    setError(null);
  };
  const showHistory = (view: "history" | "archive") => {
    setHistoryView(view);
    void listAssistantChats().then(setChats, () => setError("Chat history could not be loaded."));
  };
  const apply = async () => {
    if (!reply?.proposal) return;
    setLoading(true); setError(null);
    try {
      await onApply(reply.proposal);
      logActivity("assistant.proposalDecision", { accepted: true, operations: reply.proposal.operations.length });
      setReply(null);
    } catch (caught) { setError(getApiErrorMessage(caught, "The proposal could not be applied.")); }
    finally { setLoading(false); }
  };

  if (!open) return <button type="button" aria-label="Open AI companion" onClick={() => setOpen(true)} className="absolute left-4 top-4 z-30 rounded-full border border-panel-border bg-panel-background p-2 text-nextflow-green shadow hover:bg-accent"><Bot className="h-5 w-5" /></button>;
  return <aside aria-label="AI companion" className="absolute left-4 top-4 z-30 max-h-[85vh] w-[min(28rem,calc(100vw-2rem))] overflow-auto rounded-lg border border-panel-border bg-panel-background p-4 text-sm text-text shadow-xl">
    <div className="flex items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-semibold"><Bot className="h-5 w-5 text-nextflow-green" />AI companion</h2><button type="button" aria-label="Close AI companion" onClick={() => setOpen(false)}><X className="h-5 w-5" /></button></div>
    <p className="mt-2 text-xs text-text-light">Workflow summaries go to this installation's local Ollama server. Chats are saved on this installation.</p>
    <div className="mt-3 flex items-center gap-2 border-b border-panel-border pb-2">
      <button type="button" className={historyView === "history" ? "font-semibold" : "text-text-light"} onClick={() => showHistory("history")}>History</button>
      <button type="button" className={historyView === "archive" ? "font-semibold" : "text-text-light"} onClick={() => showHistory("archive")}>Archive</button>
      <button type="button" className="ml-auto rounded border border-panel-border px-2 py-1" onClick={() => { setSelectedId(null); setReply(null); setQuestion(""); }}>New chat</button>
    </div>
    <ul className="max-h-36 overflow-auto" aria-label={historyView === "archive" ? "Archived chats" : "Chat history"}>
      {chats.filter((chat) => chat.archived === (historyView === "archive")).map((chat) => <li key={chat._id} className="flex items-center gap-1 border-b border-panel-border py-1">
        <button type="button" onClick={() => chooseChat(chat)} className={`min-w-0 flex-1 truncate text-left ${selectedId === chat._id ? "font-semibold" : ""}`} title={chat.title}>{chat.title}</button>
        <button type="button" aria-label={`Delete chat ${chat.title}`} onClick={() => void removeChat(chat)} className="rounded p-1 text-text-light hover:text-danger"><Trash2 className="h-4 w-4" /></button>
      </li>)}
      {!chats.some((chat) => chat.archived === (historyView === "archive")) && <li className="py-2 text-xs text-text-light">No chats here.</li>}
    </ul>
    {selectedChat && <div className="mt-2 text-xs text-text-light">{selectedChat.archived ? "Archived chat" : "Chat"} · Workflow {selectedChat.workflowId}</div>}
    {selectedChat && <div className="mt-2 space-y-2">{(selectedChat.archived || !reply ? selectedChat.messages : selectedChat.messages.slice(0, -1)).map((turn) => <div key={turn._id} className="rounded border border-panel-border bg-background p-2"><p className="font-medium">{turn.question}</p><FormattedReply text={turn.reply.explanation} />{turn.reply.proposal && <FormattedReply text={turn.reply.proposal.summary} />}</div>)}</div>}
    {!status.available ? <p role="status" className="mt-3 rounded bg-accent p-2 text-text-light">{status.reason ?? "Checking local model…"}</p> : !selectedChat?.archived && <>
      <p className="mt-2 text-xs text-text-light">Local model: {status.model}</p>
      <label className="mt-3 block text-xs font-medium">Ask about this workflow<textarea value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={2000} disabled={loading} className="mt-1 w-full rounded border border-panel-border bg-background p-2" placeholder="What does this workflow do?" /></label>
      <label className="mt-2 flex items-start gap-2 text-xs"><input type="checkbox" checked={filePreviews} onChange={(event) => setFilePreviews(event.target.checked)} disabled={loading} />Include short previews of supported text inputs in this request</label>
      {filePreviews && <p className="mt-1 text-xs text-text-light">{previewNames.length ? `Previews: ${previewNames.join(", ")}` : "No supported text input is available for preview."}</p>}
      <label className="mt-2 flex items-start gap-2 text-xs"><input type="checkbox" checked={onlineDocs} onChange={(event) => setOnlineDocs(event.target.checked)} disabled={loading} />Look up official Nextflow and nf-core pages for this request</label>
      <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={loading} onClick={() => void submit("explain")} className="rounded bg-nextflow-green px-3 py-1.5 text-white disabled:opacity-50">{loading ? <Loader className="h-4 w-4 animate-spin" /> : "Explain"}</button>{failureText && <button type="button" disabled={loading} onClick={() => void submit("debug")} className="rounded border border-panel-border px-3 py-1.5 disabled:opacity-50">Debug failed run</button>}<button type="button" disabled={disabled || loading} onClick={() => void submit("propose")} className="rounded border border-panel-border px-3 py-1.5 disabled:opacity-50">Suggest change</button></div>
    </>}
    {error && <p role="alert" className="mt-3 text-danger">{error}</p>}
    {reply && !selectedChat?.archived && <section className="mt-3 rounded border border-panel-border bg-background p-3">
      {selectedChat && <p className="font-medium">{selectedChat.messages[selectedChat.messages.length - 1]?.question}</p>}
      <p className="text-xs font-medium uppercase text-text-light">Confidence: {reply.confidence}</p>
      <FormattedReply text={reply.explanation} />
      {reply.citations.length > 0 && <ul className="mt-2 space-y-1 text-xs text-text-light">{reply.citations.map((citation) => {
        const source = reply.sources?.find((item) => item.id === citation.id);
        return <li key={`${citation.id}:${citation.note}`}>{source ? <a href={source.url} target="_blank" rel="noreferrer" className="underline">{citation.id}</a> : citation.id}: {inlineMarkdown(citation.note)}</li>;
      })}</ul>}
      {reply.proposal && <div className="mt-3 border-t border-panel-border pt-2">
        <p className="font-medium">Proposed change</p><FormattedReply text={reply.proposal.summary} />
        <ol className="mt-2 list-inside list-decimal space-y-1 text-xs">{reply.proposal.operations.map((operation) => <li key={JSON.stringify(operation)}>{operationText(operation, nodes, edges)}</li>)}</ol>
        <div className="mt-3 flex gap-2"><button type="button" disabled={disabled || loading} className="rounded bg-nextflow-green px-2 py-1 text-white disabled:opacity-50" onClick={() => void apply()}>Apply proposal</button><button type="button" className="rounded border border-panel-border px-2 py-1" onClick={() => { logActivity("assistant.proposalDecision", { accepted: false, operations: reply.proposal?.operations.length ?? 0 }); setReply(null); }}>Dismiss</button></div>
      </div>}
    </section>}
  </aside>;
};
export default AiCompanionPanel;
