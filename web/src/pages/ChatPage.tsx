import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Send,
  Trash2,
  ImagePlus,
  X,
  Bot,
  Loader2,
  Wrench,
  Brain,
  Bell,
  Sparkles,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatShortTimeInTz, shortJid } from '../lib/format';
import type { ChatRecord, DashboardChatMessage } from '../types';
import { ConfirmDialog } from '../components/Modal';
import { useToast } from '../components/Toast';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const STARTER_PROMPTS = [
  'What memories do we have saved?',
  'List all pending reminders',
  'Summarize active moderation rules',
  'Tell me a fun fact',
];

interface ChatPageProps {
  defaultTimezone: string;
}

export function ChatPage({ defaultTimezone }: ChatPageProps) {
  const toast = useToast();
  const [chats, setChats] = useState<ChatRecord[]>([]);
  const [scope, setScope] = useState<string>('global');
  const [targetChatJid, setTargetChatJid] = useState<string>('');
  const [messages, setMessages] = useState<DashboardChatMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const tempIdRef = useRef(-1);

  useEffect(() => {
    api
      .getChats()
      .then((res) => setChats(res.chats))
      .catch(() => {});
  }, []);

  const loadHistory = useCallback(
    async (selectedScope: string) => {
      setLoadingHistory(true);
      try {
        const res = await api.getDashboardChatHistory(selectedScope, 60);
        setMessages(res.messages);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to load chat history');
      } finally {
        setLoadingHistory(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    void loadHistory(scope);
  }, [scope, loadHistory]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const readImageFile = (file: File) => {
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      toast.error('Only JPEG, PNG, or WebP images are supported.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error('Image must be 5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageDataUrl(reader.result);
        setImageName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) readImageFile(file);
    e.target.value = '';
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          readImageFile(file);
          e.preventDefault();
          return;
        }
      }
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if ((!text && !imageDataUrl) || sending) return;

    const currentImage = imageDataUrl;
    const optimisticUser: DashboardChatMessage = {
      id: tempIdRef.current--,
      chatJid: scope === 'global' ? 'dashboard:global' : `dashboard:${scope}`,
      role: 'user',
      senderName: 'You',
      content: text || '(image attached)',
      createdAtMs: Date.now(),
      imagePreviewUrl: currentImage ?? undefined,
    };

    setMessages((prev) => [...prev, optimisticUser]);
    if (overrideText === undefined) setInput('');
    setImageDataUrl(null);
    setImageName(null);
    setSending(true);

    try {
      const res = await api.sendDashboardChatMessage({
        message: text,
        scope,
        targetChatJid: targetChatJid || null,
        imageDataUrl: currentImage,
      });
      const botMsg: DashboardChatMessage = {
        id: tempIdRef.current--,
        chatJid: res.historyKey,
        role: 'assistant',
        senderName: 'HomerBOT',
        content: res.reply,
        createdAtMs: Date.now(),
        model: res.model,
        effort: res.effort,
        latencyMs: res.latencyMs,
        toolsUsed: res.toolsUsed,
        memoriesUsed: res.memoriesUsed,
      };
      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send message');
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      if (overrideText === undefined) setInput(text);
      if (currentImage) setImageDataUrl(currentImage);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleClearHistory = async () => {
    setClearing(true);
    try {
      await api.clearDashboardChatHistory(scope);
      setMessages([]);
      setClearOpen(false);
      toast.success('Dashboard chat history cleared.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to clear history');
    } finally {
      setClearing(false);
    }
  };

  const selectedChatName =
    scope === 'global'
      ? 'Global (Dashboard)'
      : chats.find((c) => c.jid === scope)?.name || shortJid(scope);

  return (
    <div className="flex h-[calc(100vh-8rem)] min-h-[520px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      {/* Header / Scope controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              <Brain className="h-3 w-3" />
              Context Scope
            </label>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="global">Global (Dashboard)</option>
              {chats.map((c) => (
                <option key={c.jid} value={c.jid}>
                  {c.name || shortJid(c.jid)} ({c.chatType})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              <Bell className="h-3 w-3" />
              Deliver Reminders To
            </label>
            <select
              value={targetChatJid}
              onChange={(e) => setTargetChatJid(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="">
                {scope === 'global' ? 'Auto (Note to Self DM)' : `Same chat (${selectedChatName})`}
              </option>
              {chats.map((c) => (
                <option key={c.jid} value={c.jid}>
                  {c.name || shortJid(c.jid)} ({c.chatType})
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          type="button"
          disabled={messages.length === 0 || clearing}
          onClick={() => setClearOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear
        </button>
      </div>

      {/* Messages area */}
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
        {loadingHistory ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading conversation...
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <Bot className="h-6 w-6" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900">
              Chat with HomerBOT ({selectedChatName})
            </h3>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              History here is kept separate from WhatsApp. You have full global admin permissions to
              manage memories, reminders, moderation rules, and test images.
            </p>
            <div className="mt-5 flex max-w-lg flex-wrap justify-center gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void handleSend(prompt)}
                  className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => {
            const isUser = m.role === 'user';
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm shadow-2xs sm:max-w-[75%] ${
                    isUser
                      ? 'rounded-br-sm bg-slate-900 text-white'
                      : 'rounded-bl-sm border border-slate-200 bg-slate-50 text-slate-900'
                  }`}
                >
                  {m.imagePreviewUrl && (
                    <img
                      src={m.imagePreviewUrl}
                      alt="Attached"
                      className="mb-2 max-h-48 rounded-lg object-contain"
                    />
                  )}
                  <div className="whitespace-pre-wrap break-words leading-relaxed">
                    {m.content}
                  </div>
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-1.5 px-1 text-[10px] text-slate-400">
                  <span>{formatShortTimeInTz(m.createdAtMs, defaultTimezone)}</span>
                  {!isUser && m.model && (
                    <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-600">
                      <Sparkles className="h-2.5 w-2.5 text-purple-500" />
                      {m.model}
                      {m.effort ? ` (${m.effort})` : ''}
                      {m.latencyMs ? ` · ${m.latencyMs}ms` : ''}
                    </span>
                  )}
                  {!isUser && typeof m.memoriesUsed === 'number' && m.memoriesUsed > 0 && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-sky-700">
                      <Brain className="h-2.5 w-2.5" />
                      {m.memoriesUsed} mem
                    </span>
                  )}
                  {!isUser &&
                    m.toolsUsed?.map((t, idx) => (
                      <span
                        key={`${t.name}-${idx}`}
                        className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono ${
                          t.ok
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        <Wrench className="h-2.5 w-2.5" />
                        {t.name}
                        {t.ok ? (
                          <CheckCircle2 className="h-2.5 w-2.5" />
                        ) : (
                          <XCircle className="h-2.5 w-2.5" />
                        )}
                      </span>
                    ))}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-start">
            <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
              Thinking...
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <div className="border-t border-slate-100 bg-white p-3 sm:p-4">
        {imageDataUrl && (
          <div className="mb-2.5 inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-1.5 pr-2.5">
            <img
              src={imageDataUrl}
              alt="Preview"
              className="h-10 w-10 rounded-lg object-cover"
            />
            <span className="max-w-[180px] truncate text-xs text-slate-700">
              {imageName || 'Attached image'}
            </span>
            <button
              type="button"
              onClick={() => {
                setImageDataUrl(null);
                setImageName(null);
              }}
              className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              aria-label="Remove image"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={sending}
            title="Attach image (JPEG, PNG, WebP up to 5 MB)"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
          >
            <ImagePlus className="h-4 w-4" />
          </button>

          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={`Message HomerBOT (${selectedChatName})... Enter to send, Shift+Enter for newline`}
            className="max-h-36 min-h-[40px] flex-1 resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />

          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={sending || (!input.trim() && !imageDataUrl)}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">Send</span>
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        onConfirm={handleClearHistory}
        title="Clear Dashboard Chat?"
        description={`Clear your dashboard conversation history for "${selectedChatName}"? Real WhatsApp chats, memories, and reminders are not affected.`}
        confirmLabel="Clear History"
        loading={clearing}
      />
    </div>
  );
}
