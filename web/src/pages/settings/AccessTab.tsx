import { Users } from 'lucide-react';
import type { RuntimeSettings } from '../../types';
import { Toggle } from '../../components/Toggle';
import { PhoneChipInput } from '../../components/PhoneChipInput';

interface AccessTabProps {
  form: RuntimeSettings;
  onChange: (patch: Partial<RuntimeSettings>) => void;
}

export function AccessTab({ form, onChange }: AccessTabProps) {
  return (
    <div className="space-y-5">
      {/* Chat Discovery Defaults */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Chat Defaults</h2>
          <p className="text-xs text-slate-500">
            Control how newly discovered chats and your own self-chat are handled
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
            <Toggle
              checked={form.allow_all_chats}
              onChange={(val) => onChange({ allow_all_chats: val })}
              label="Allow all newly discovered chats"
              description="Off by default (safer): new groups stay disabled until enabled in Chats."
            />
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
            <Toggle
              checked={form.allow_self_chat}
              onChange={(val) => onChange({ allow_self_chat: val })}
              label="Allow self-chat & manual owner commands"
              description="Let the linked WhatsApp account use Note to Self and !commands in groups."
            />
          </div>
        </div>
      </section>

      {/* Phone Number Roles & Whitelists */}
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Roles &amp; Whitelists</h2>
            <p className="text-xs text-slate-500">
              International digits only, no <code className="font-mono">+</code> (e.g.{' '}
              <code className="font-mono">51999888777</code>). Per-group overrides live in{' '}
              <strong>Chats → Configure</strong>.
            </p>
          </div>
        </div>
        <div className="divide-y divide-slate-100">
          <div className="grid grid-cols-1 gap-3 p-5 lg:grid-cols-3 lg:items-start">
            <div>
              <div className="text-sm font-medium text-slate-900">Global Admins</div>
              <p className="mt-0.5 text-xs text-slate-500">
                Full access across all chats: global memories, reminders, moderation rules, and
                deletion approvals.
              </p>
            </div>
            <div className="lg:col-span-2">
              <PhoneChipInput
                values={form.admin_numbers}
                onChange={(next) => onChange({ admin_numbers: next })}
                placeholder="Add phone number (Enter or comma)"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 p-5 lg:grid-cols-3 lg:items-start">
            <div>
              <div className="text-sm font-medium text-slate-900">Reply Whitelist</div>
              <p className="mt-0.5 text-xs text-slate-500">
                Leave empty to answer everyone. When set, only these numbers (plus admins) receive
                replies. Moderation still runs on everyone.
              </p>
            </div>
            <div className="lg:col-span-2">
              <PhoneChipInput
                values={form.allowed_reply_numbers}
                onChange={(next) => onChange({ allowed_reply_numbers: next })}
                placeholder="Leave empty for everyone"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 p-5 lg:grid-cols-3 lg:items-start">
            <div>
              <div className="text-sm font-medium text-slate-900">Memory Writers</div>
              <p className="mt-0.5 text-xs text-slate-500">
                Trusted non-admins allowed to <strong>add</strong> chat-scoped memories. Global
                memories and deletions stay admin-only.
              </p>
            </div>
            <div className="lg:col-span-2">
              <PhoneChipInput
                values={form.memory_writer_numbers}
                onChange={(next) => onChange({ memory_writer_numbers: next })}
                placeholder="Add trusted writer number"
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
