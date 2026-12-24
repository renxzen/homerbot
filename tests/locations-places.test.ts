import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WAMessage } from '@whiskeysockets/baileys';
import { openDatabase, type Db } from '../src/db/index.js';
import { MemoryStore } from '../src/features/memory.js';
import { ReminderStore } from '../src/features/reminders.js';
import { ModerationStore } from '../src/features/moderation.js';
import {
  MS_PER_DAY,
  MemberLocationStore,
  isLocationFresh,
  resolveMemberKey,
} from '../src/features/locations.js';
import { createPlacesService, searchGooglePlaces } from '../src/features/places.js';
import { executeToolWithResult, type ToolExecutionContext, type ToolStores } from '../src/llm/tools.js';
import { parseIncomingMessage } from '../src/wa/parser.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { SettingsStore } from '../src/features/settings.js';
import { ChatsStore } from '../src/features/chats.js';
import { ActivityStore } from '../src/features/activity.js';
import { MessageRouter } from '../src/bot/router.js';

const CHAT_A = '120363000000000001@g.us';
const CALLER_JID = '51911111111@s.whatsapp.net';
const MEMBER_A_JID = '51922222222@s.whatsapp.net';
const MEMBER_B_JID = '51933333333@s.whatsapp.net';
const MEMBER_C_JID = '51944444444@s.whatsapp.net';
const MEMBER_D_JID = '51955555555@s.whatsapp.net';

function makeCtx(overrides: Partial<ToolExecutionContext> = {}): ToolExecutionContext {
  return {
    chatJid: CHAT_A,
    senderJid: CALLER_JID,
    senderName: 'Admin',
    timezone: 'America/Lima',
    isGlobalAdmin: false,
    canManageChatData: false,
    canModerateChat: false,
    useGlobalMemories: true,
    locationTtlDays: 5,
    ...overrides,
  };
}

describe('WhatsApp location parsing', () => {
  const botIds = { jid: '51900000000@s.whatsapp.net', lid: '10000000@lid' };

  it('extracts direct locationMessage, liveLocationMessage, and quoted locationMessage', () => {
    const directMsg: WAMessage = {
      key: { remoteJid: CHAT_A, id: 'loc1', participant: CALLER_JID, fromMe: false },
      pushName: 'Alice',
      message: {
        locationMessage: {
          degreesLatitude: -12.1211,
          degreesLongitude: -77.0297,
          name: 'Central Park',
          address: 'Downtown',
          comment: '!here is my location',
        },
      },
    };
    const parsedDirect = parseIncomingMessage(directMsg, botIds)!;
    expect(parsedDirect.text).toBe('!here is my location');
    expect(parsedDirect.location).toEqual({
      latitude: -12.1211,
      longitude: -77.0297,
      name: 'Central Park',
      address: 'Downtown',
      isLive: false,
    });
    expect(parsedDirect.quotedLocation).toBeNull();

    const liveMsg: WAMessage = {
      key: { remoteJid: CHAT_A, id: 'loc2', participant: CALLER_JID, fromMe: false },
      message: {
        liveLocationMessage: {
          degreesLatitude: -12.1,
          degreesLongitude: -77.03,
          caption: 'Walking here',
        },
      },
    };
    const parsedLive = parseIncomingMessage(liveMsg, botIds)!;
    expect(parsedLive.text).toBe('Walking here');
    expect(parsedLive.location?.isLive).toBe(true);
    expect(parsedLive.location?.latitude).toBe(-12.1);

    const quotedMsg: WAMessage = {
      key: { remoteJid: CHAT_A, id: 'loc3', participant: CALLER_JID, fromMe: false },
      message: {
        extendedTextMessage: {
          text: '!save this pin',
          contextInfo: {
            stanzaId: 'loc1',
            participant: MEMBER_A_JID,
            quotedMessage: {
              locationMessage: {
                degreesLatitude: -12.09,
                degreesLongitude: -77.04,
                name: 'Uptown',
              },
            },
          },
        },
      },
    };
    const parsedQuoted = parseIncomingMessage(quotedMsg, botIds)!;
    expect(parsedQuoted.location).toBeNull();
    expect(parsedQuoted.quotedLocation).toEqual({
      latitude: -12.09,
      longitude: -77.04,
      name: 'Uptown',
      address: null,
      isLive: false,
    });
  });

  it('attributes fromMe messages consistently to owner phone JID + LID across groups and DMs', () => {
    const groupFromMe: WAMessage = {
      key: {
        remoteJid: CHAT_A,
        id: 'g-self',
        fromMe: true,
        participant: '10000000@lid', // WhatsApp omits participantAlt on owner group msgs
      },
      pushName: 'owner',
      message: { conversation: '!farmacias' },
    };
    const dmFromMe: WAMessage = {
      key: {
        remoteJid: '20000000000002@lid',
        id: 'dm-self',
        fromMe: true,
        remoteJidAlt: '51988887777@s.whatsapp.net', // Recipient's phone, NOT the owner's
      } as WAMessage['key'],
      pushName: 'owner',
      message: { conversation: '!lugares' },
    };

    const parsedGroup = parseIncomingMessage(groupFromMe, botIds)!;
    const parsedDm = parseIncomingMessage(dmFromMe, botIds)!;

    expect(parsedGroup.senderJid).toBe(botIds.jid);
    expect(parsedGroup.senderAltJid).toBe(botIds.lid);
    expect(parsedDm.senderJid).toBe(botIds.jid);
    expect(parsedDm.senderAltJid).toBe(botIds.lid);
    expect(resolveMemberKey(parsedGroup.senderJid, parsedGroup.senderAltJid)).toBe('51900000000');
    expect(resolveMemberKey(parsedDm.senderJid, parsedDm.senderAltJid)).toBe('51900000000');
  });
});

describe('MemberLocationStore & Places tools', () => {
  let db: Db;
  let locations: MemberLocationStore;
  let stores: ToolStores;
  const searchMock = vi.fn();

  beforeEach(() => {
    db = openDatabase(':memory:');
    locations = new MemberLocationStore(db);
    searchMock.mockReset();
    searchMock.mockResolvedValue([
      {
        name: 'Corner Pharmacy',
        address: '123 Main St',
        distanceMeters: 240,
        openNow: true,
        rating: 4.5,
        googleMapsUrl: 'https://maps.google.com/?cid=123',
      },
    ]);
    stores = {
      memories: new MemoryStore(db),
      reminders: new ReminderStore(db),
      moderation: new ModerationStore(db),
      locations,
      places: {
        isConfigured: () => true,
        searchText: searchMock,
      },
    };
  });

  afterEach(() => {
    db.close();
    vi.restoreAllMocks();
  });

  it('resolves phone keys over LID and handles TTL=0 as never expire', () => {
    expect(resolveMemberKey('999888@lid', '51999888777@s.whatsapp.net')).toBe('51999888777');
    expect(resolveMemberKey('999888@lid', null)).toBe('999888@lid');

    const old = locations.upsert({
      memberKey: '51999888777',
      lidJid: '999888@lid',
      displayName: 'Test',
      latitude: -12.12,
      longitude: -77.03,
      nowMs: Date.now() - 30 * MS_PER_DAY,
    });
    expect(isLocationFresh(old, 5)).toBe(false);
    expect(isLocationFresh(old, 0)).toBe(true);
    // Lookup via LID-only resolves through lid_jid index
    expect(locations.getByIdentity('999888@lid')?.memberKey).toBe('51999888777');
  });

  it('returns not_configured when GOOGLE_MAPS_API_KEY is missing (Case 2)', async () => {
    stores.places = createPlacesService({ apiKey: '' });
    const res = await executeToolWithResult(
      'search_places',
      JSON.stringify({ query: 'open restaurants' }),
      makeCtx(),
      stores,
    );
    expect(res.ok).toBe(false);
    const data = JSON.parse(res.content);
    expect(data.status).toBe('not_configured');
    expect(data.error).toMatch(/GOOGLE_MAPS_API_KEY/i);
  });

  it('handles missing location, save_my_location, and fresh search (Cases 1 & 4)', async () => {
    const missing = await executeToolWithResult(
      'search_places',
      JSON.stringify({ query: 'open restaurants', open_now: true }),
      makeCtx(),
      stores,
    );
    const missingData = JSON.parse(missing.content);
    expect(missingData.status).toBe('location_required');
    expect(searchMock).not.toHaveBeenCalled();

    const save = await executeToolWithResult(
      'save_my_location',
      '{}',
      makeCtx({
        attachedLocation: {
          latitude: -12.1211,
          longitude: -77.0297,
          name: 'Downtown',
          address: 'Test City',
          isLive: false,
        },
      }),
      stores,
    );
    expect(save.ok).toBe(true);
    expect(JSON.parse(save.content)).not.toHaveProperty('latitude');

    const search = await executeToolWithResult(
      'search_places',
      JSON.stringify({ query: 'pharmacies', open_now: true }),
      makeCtx(),
      stores,
    );
    expect(search.ok).toBe(true);
    const searchData = JSON.parse(search.content);
    expect(searchData.usedLocation).toBe('saved_pin');
    expect(searchData.places).toHaveLength(1);
    expect(searchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'pharmacies',
        latitude: -12.1211,
        longitude: -77.0297,
        openNow: true,
      }),
    );
  });

  it('requires confirmation for stale location without leaking coords (Case 5)', async () => {
    locations.upsert({
      memberKey: '51911111111',
      displayName: 'Admin',
      latitude: -12.1211,
      longitude: -77.0297,
      label: 'Secret Home Address',
      nowMs: Date.now() - 8 * MS_PER_DAY,
    });

    const stale = await executeToolWithResult(
      'search_places',
      JSON.stringify({ query: 'open pharmacies', open_now: true }),
      makeCtx({ locationTtlDays: 5 }),
      stores,
    );
    const staleData = JSON.parse(stale.content);
    expect(staleData.status).toBe('confirmation_required');
    expect(staleData.ageDays).toBeGreaterThanOrEqual(7);
    expect(stale.content).not.toContain('-12.1211');
    expect(stale.content).not.toContain('-77.0297');
    expect(stale.content).not.toContain('Secret Home Address');
    expect(searchMock).not.toHaveBeenCalled();

    // Path Yes: confirm refreshes TTL
    const confirmed = await executeToolWithResult('confirm_my_location', '{}', makeCtx(), stores);
    expect(confirmed.ok).toBe(true);

    const retry = await executeToolWithResult(
      'search_places',
      JSON.stringify({ query: 'open pharmacies', open_now: true }),
      makeCtx({ locationTtlDays: 5 }),
      stores,
    );
    expect(retry.ok).toBe(true);
    expect(JSON.parse(retry.content).usedLocation).toBe('saved_pin');
  });

  it('enforces admin RBAC and supports source/target copy without leaking coords (Case 3)', async () => {
    locations.upsert({
      memberKey: '51911111111',
      displayName: 'Admin',
      latitude: -12.1,
      longitude: -77.01,
      label: 'Admin Pin',
    });
    locations.upsert({
      memberKey: '51922222222',
      displayName: 'Alice',
      latitude: -12.2,
      longitude: -77.02,
      label: 'Alice Pin',
    });
    locations.upsert({
      memberKey: '51933333333',
      displayName: 'Bob',
      latitude: -12.3,
      longitude: -77.03,
      label: 'Bob Pin',
    });

    const recentSenders = () => [
      { jid: MEMBER_C_JID, altJid: null, name: 'Carol' },
      { jid: MEMBER_D_JID, altJid: null, name: 'Dan' },
      { jid: MEMBER_A_JID, altJid: null, name: 'Alice' },
      { jid: MEMBER_B_JID, altJid: null, name: 'Bob' },
    ];

    // Regular member denied
    const denied = await executeToolWithResult(
      'copy_member_location',
      JSON.stringify({ source: 'Alice', target: 'me' }),
      makeCtx({ canManageChatData: false, isGlobalAdmin: false, getRecentSenders: recentSenders }),
      stores,
    );
    expect(denied.ok).toBe(false);
    expect(JSON.parse(denied.content).error).toMatch(/Permission denied/i);

    // Per-group admin allowed: "Carol is in the same location as me"
    const adminCtx = makeCtx({
      canManageChatData: true,
      isGlobalAdmin: false,
      getRecentSenders: recentSenders,
    });
    const toCarol = await executeToolWithResult(
      'copy_member_location',
      JSON.stringify({ source: 'me', target: 'Carol' }),
      adminCtx,
      stores,
    );
    expect(toCarol.ok).toBe(true);
    expect(toCarol.content).not.toContain('-12.1');
    expect(locations.getByKey('51944444444')?.latitude).toBe(-12.1);

    // "Bob (saved) is in the same location as Dan"
    const toDan = await executeToolWithResult(
      'copy_member_location',
      JSON.stringify({ source: 'Bob', target: 'Dan' }),
      adminCtx,
      stores,
    );
    expect(toDan.ok).toBe(true);
    expect(locations.getByKey('51955555555')?.latitude).toBe(-12.3);

    // "I am in the same location as Alice"
    const toMe = await executeToolWithResult(
      'copy_member_location',
      JSON.stringify({ source: 'Alice' }),
      adminCtx,
      stores,
    );
    expect(toMe.ok).toBe(true);
    expect(locations.getByKey('51911111111')?.latitude).toBe(-12.2);
  });

  it('calls Google Places API (New) with field mask, openNow, and computes distance', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          places: [
            {
              displayName: { text: 'Burger Spot' },
              formattedAddress: '400 Oak Ave',
              location: { latitude: -12.1211, longitude: -77.0287 },
              rating: 4.3,
              userRatingCount: 512,
              currentOpeningHours: { openNow: true },
              priceLevel: 'PRICE_LEVEL_INEXPENSIVE',
              nationalPhoneNumber: '01 419 1919',
              googleMapsUri: 'https://maps.google.com/?cid=456',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const results = await searchGooglePlaces('test-key', {
      query: 'burgers',
      latitude: -12.1211,
      longitude: -77.0297,
      openNow: true,
      maxResults: 3,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://places.googleapis.com/v1/places:searchText');
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-Goog-Api-Key']).toBe('test-key');
    expect(headers['X-Goog-FieldMask']).toContain('places.currentOpeningHours.openNow');
    const sentBody = JSON.parse(String(init?.body));
    expect(sentBody.openNow).toBe(true);
    expect(sentBody.maxResultCount).toBe(3);
    expect(sentBody.locationBias.circle.center).toEqual({
      latitude: -12.1211,
      longitude: -77.0297,
    });

    expect(results[0]).toMatchObject({
      name: 'Burger Spot',
      address: '400 Oak Ave',
      openNow: true,
      rating: 4.3,
      ratingCount: 512,
      priceLevel: '$',
      phone: '01 419 1919',
      googleMapsUrl: 'https://maps.google.com/?cid=456',
    });
    expect(results[0]!.distanceMeters).toBeGreaterThan(50);
    expect(results[0]!.distanceMeters).toBeLessThan(200);
  });
});

describe('MessageRouter location pin gating', () => {
  it('ignores unprompted pins in mention_only groups but forwards triggered pin replies', async () => {
    const db = openDatabase(':memory:');
    const cfg = loadConfig({ DATA_DIR: '/tmp/homerbot-loc-test' });
    const settings = new SettingsStore(db, cfg);
    settings.update({ ack_mode: 'none', allow_all_chats: false });
    const chats = new ChatsStore(db);
    chats.create({
      jid: CHAT_A,
      name: 'Test Group',
      chatType: 'group',
      respondMode: 'mention_only',
      moderateEnabled: false,
    });

    const botJid = '51900000000@s.whatsapp.net';
    const agentRun = vi.fn(async () => 'Saved!');
    const sent: string[] = [];
    const waStub = {
      getBotIdentities: () => ({ jid: botJid, lid: '10000000@lid' }),
      wasSentByBot: (id?: string | null) => id === 'bot-ask-loc',
      getGroupInfo: async () => ({
        name: 'Test Group',
        botIsAdmin: false,
        adminJids: [],
        adminPhones: [],
      }),
      isWaGroupAdmin: async () => false,
      getRecentSenders: () => [],
      sendText: async (_jid: string, text: string) => {
        sent.push(text);
        return undefined;
      },
      editText: async () => undefined,
      react: async () => undefined,
      setTyping: async () => undefined,
    };

    const router = new MessageRouter({
      wa: waStub as never,
      settings,
      chats,
      memories: new MemoryStore(db),
      reminders: new ReminderStore(db),
      moderation: new ModerationStore(db),
      activity: new ActivityStore(db),
      agent: { run: agentRun } as never,
      logger: createLogger('silent', false),
    });

    // Casual unprompted pin in group -> ignored
    await router.handleIncoming({
      key: { remoteJid: CHAT_A, id: 'pin-casual', participant: CALLER_JID, fromMe: false },
      pushName: 'Alice',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: {
        locationMessage: {
          degreesLatitude: -12.11,
          degreesLongitude: -77.02,
        },
      },
    });
    expect(agentRun).not.toHaveBeenCalled();

    // Bare pin replying to the bot -> triggers agent with attachedLocation
    await router.handleIncoming({
      key: { remoteJid: CHAT_A, id: 'pin-reply', participant: CALLER_JID, fromMe: false },
      pushName: 'Alice',
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: {
        locationMessage: {
          degreesLatitude: -12.1211,
          degreesLongitude: -77.0297,
          name: 'Parque Kennedy',
          contextInfo: {
            stanzaId: 'bot-ask-loc',
            participant: botJid,
          },
        },
      },
    });
    expect(agentRun).toHaveBeenCalledTimes(1);
    const callArg = agentRun.mock.calls[0]![0] as {
      userText: string;
      toolCtx: ToolExecutionContext;
    };
    expect(callArg.userText).toContain('location pin');
    expect(callArg.toolCtx.attachedLocation).toEqual({
      latitude: -12.1211,
      longitude: -77.0297,
      name: 'Parque Kennedy',
      address: null,
      isLive: false,
    });
    expect(callArg.toolCtx.attachedLocationSource).toBe('direct');
    expect(sent).toEqual(['Saved!']);

    db.close();
  });
});
