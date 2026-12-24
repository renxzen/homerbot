import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { shortJid } from './format';
import type { ChatRecord } from '../types';

export function useChats() {
  const [chats, setChats] = useState<ChatRecord[]>([]);

  const reload = useCallback(async () => {
    try {
      const res = await api.getChats();
      setChats(res.chats);
    } catch {
      // non-fatal auxiliary lookup
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const chatMap = useMemo(() => {
    const map = new Map<string, ChatRecord>();
    for (const c of chats) map.set(c.jid, c);
    return map;
  }, [chats]);

  const chatName = useCallback(
    (jid: string) => {
      const found = chatMap.get(jid);
      return found ? found.name || shortJid(jid) : shortJid(jid);
    },
    [chatMap]
  );

  return { chats, chatMap, chatName, reload };
}
