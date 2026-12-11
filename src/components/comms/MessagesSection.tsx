"use client";

/**
 * Private messages for every role (#15), shown as conversations. Who may
 * message whom is the API's rule (src/lib/school/messages.ts): staff may
 * message anyone active in the school, parents and students staff only;
 * the contact list already reflects it.
 */
import { useMemo, useState } from "react";
import { Loader2, RefreshCw, Send } from "lucide-react";
import { toast } from "sonner";
import { useApi } from "@/hooks/use-api";
import { apiPatch, apiPost } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CardContent } from "@/components/ui/card";
import { ErrorText, Field, Loading, Panel, ROLE_LABELS, SectionHeader, Select } from "@/components/school-admin/kit";
import { formatWhen } from "./when";

export type Message = {
  id: string;
  senderId: string;
  senderName: string | null;
  recipientId: string;
  recipientName: string | null;
  body: string;
  readAt: string | null;
  createdAt: string;
  mine: boolean;
};

type Contact = { userId: string; name: string | null; email: string; role: string };
type Conversation = { userId: string; name: string; last: Message; unread: number };

const otherParty = (m: Message) => (m.mine ? m.recipientId : m.senderId);

export default function MessagesSection({ intro }: { intro?: string }) {
  const messages = useApi<Message[]>("/api/messages");
  const contacts = useApi<Contact[]>("/api/messages", { contacts: "true" });
  const [withId, setWithId] = useState<string | null>(null);
  const refetchMessages = messages.refetch;

  const contactById = useMemo(() => new Map((contacts.data ?? []).map((c) => [c.userId, c])), [contacts.data]);
  const conversations = useMemo(() => {
    // Messages come newest first, so the first one seen per person is the latest.
    const byPerson = new Map<string, Conversation>();
    for (const m of messages.data ?? []) {
      const id = otherParty(m);
      const convo = byPerson.get(id) ?? { userId: id, name: (m.mine ? m.recipientName : m.senderName) ?? "Someone", last: m, unread: 0 };
      if (!m.mine && !m.readAt) convo.unread += 1;
      byPerson.set(id, convo);
    }
    return [...byPerson.values()];
  }, [messages.data]);

  const nameOf = (userId: string) => {
    const c = contactById.get(userId);
    return c ? c.name ?? c.email : conversations.find((x) => x.userId === userId)?.name ?? "Someone";
  };

  const open = async (userId: string) => {
    setWithId(userId);
    const unread = (messages.data ?? []).filter((m) => !m.mine && !m.readAt && m.senderId === userId);
    if (unread.length === 0) return;
    try {
      await Promise.all(unread.map((m) => apiPatch("/api/messages", { id: m.id })));
    } finally {
      refetchMessages();
    }
  };

  const thread = withId ? (messages.data ?? []).filter((m) => otherParty(m) === withId).reverse() : [];
  const startable = (contacts.data ?? []).filter((c) => !conversations.some((x) => x.userId === c.userId));

  return (
    <div>
      <SectionHeader
        title="Messages"
        intro={intro ?? "Private conversations with people in your school."}
        action={
          <Button variant="outline" className="gap-2 rounded-xl font-semibold" onClick={() => { refetchMessages(); contacts.refetch(); }}>
            <RefreshCw className="w-4 h-4" /> Refresh
          </Button>
        }
      />
      {messages.isLoading && !messages.data && <Loading what="messages" />}
      <ErrorText>{messages.error ?? contacts.error}</ErrorText>
      <div className="grid gap-6 lg:grid-cols-[20rem_1fr]">
        <Panel>
          <CardContent className="p-4 space-y-4">
            <Field label="New conversation">
              <Select value="" onChange={(e) => e.target.value && open(e.target.value)} disabled={startable.length === 0}>
                <option value="">{startable.length === 0 ? "No one else to message" : "Choose a person…"}</option>
                {startable.map((c) => (
                  <option key={c.userId} value={c.userId}>
                    {c.name ?? c.email} · {ROLE_LABELS[c.role] ?? c.role}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="space-y-1">
              {conversations.length === 0 && !messages.isLoading && (
                <p className="text-sm text-slate-500 font-medium p-2">No messages yet.</p>
              )}
              {conversations.map((c) => (
                <button
                  key={c.userId}
                  onClick={() => open(c.userId)}
                  aria-current={withId === c.userId ? "true" : undefined}
                  className={`w-full text-left p-3 rounded-xl border transition-all ${
                    withId === c.userId ? "bg-slate-900 text-white border-slate-900" : "bg-slate-50/60 border-slate-100 hover:bg-slate-100"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold truncate">{c.name}</span>
                    {c.unread > 0 && (
                      <span className="text-[11px] font-bold bg-blue-600 text-white rounded-full px-2 py-0.5" aria-label={`${c.unread} unread`}>
                        {c.unread}
                      </span>
                    )}
                  </div>
                  <p className={`text-xs truncate mt-1 ${withId === c.userId ? "text-slate-300" : "text-slate-500"}`}>
                    {c.last.mine ? "You: " : ""}
                    {c.last.body}
                  </p>
                </button>
              ))}
            </div>
          </CardContent>
        </Panel>

        <Panel>
          <CardContent className="p-6">
            {withId ? (
              <Thread key={withId} name={nameOf(withId)} role={contactById.get(withId)?.role} messages={thread} recipientId={withId} canReply={!contacts.data || contactById.has(withId)} onSent={refetchMessages} />
            ) : (
              <p className="text-sm text-slate-500 font-medium text-center py-16">Choose a conversation, or start a new one.</p>
            )}
          </CardContent>
        </Panel>
      </div>
    </div>
  );
}

function Thread({
  name,
  role,
  messages,
  recipientId,
  canReply,
  onSent,
}: {
  name: string;
  role?: string;
  messages: Message[];
  recipientId: string;
  canReply: boolean;
  onSent: () => unknown;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await apiPost("/api/messages", { recipientId, body: body.trim() });
      setBody("");
      await onSent();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Your message wasn't sent. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="border-b border-slate-100 pb-3">
        <h3 className="text-base font-bold text-slate-800">{name}</h3>
        {role && <p className="text-xs text-slate-500 font-medium">{ROLE_LABELS[role] ?? role}</p>}
      </div>
      <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
        {messages.length === 0 && <p className="text-sm text-slate-500 font-medium">No messages yet. Say hello.</p>}
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[75%] rounded-2xl px-4 py-2.5 ${m.mine ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-800"}`}>
              <p className="text-sm whitespace-pre-line">{m.body}</p>
              <p className={`text-[11px] mt-1 ${m.mine ? "text-slate-300" : "text-slate-500"}`}>
                {formatWhen(m.createdAt)}
                {m.mine && m.readAt ? " · Read" : ""}
              </p>
            </div>
          </div>
        ))}
      </div>
      {canReply ? (
        <div className="flex gap-2 items-end">
          <Textarea
            value={body}
            maxLength={5000}
            rows={2}
            placeholder={`Message ${name}`}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
            }}
            className="border-slate-200/60 bg-slate-50/50"
          />
          <Button onClick={send} disabled={busy || !body.trim()} aria-label="Send" className="bg-slate-900 hover:bg-slate-800 text-white rounded-xl h-10">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-slate-500 font-medium">You can no longer reply here: this person isn&apos;t an active member you can message.</p>
      )}
    </div>
  );
}
