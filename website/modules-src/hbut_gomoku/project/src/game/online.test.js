import { describe, expect, it, vi } from 'vitest'
import { getCell } from './gomoku.js'
import {
  DEFAULT_NOSTR_RELAY_URLS,
  DEFAULT_TORRENT_TRACKER_URLS,
  MATCHMAKING_ROOM_CODE,
  ONLINE_APP_ID,
  TRYSTERO_TORRENT_URL,
  applyLocalMove,
  applyLobbyMessage,
  applyPeerJoined,
  applyRemoteMove,
  applyRemoteRestart,
  applySnapshotMessage,
  buildCancelMessage,
  buildLobbyPresenceMessage,
  buildMatchStartMessage,
  buildQueueMessage,
  buildRestartMessage,
  buildSnapshotMessage,
  createMatchmakingState,
  createHfRelayGomokuRoom,
  createOnlineState,
  createRoomCode,
  createTrysteroGomokuRoom,
  getMatchmakingOnlineCount,
  getMatchmakingQueueCount,
  markOnlineTimeout,
  nextOnlineStrategy,
  normalizeRoomCode,
  resolveMatchPair
} from './online.js'

describe('湖工五子棋联机协议', () => {
  it('规范化房间号并创建可分享房间号', () => {
    expect(normalizeRoomCode(' hbut-12_3  ')).toBe('HBUT123')
    expect(normalizeRoomCode('')).toBe('')
    expect(createRoomCode(() => 0.123456)).toMatch(/^HBUT-[A-Z0-9]{4}-[A-Z0-9]{4}$/)
  })

  it('房间码默认使用密码学安全随机源（crypto.getRandomValues）', () => {
    const spy = vi.spyOn(crypto, 'getRandomValues')
    try {
      const code = createRoomCode()
      expect(code).toMatch(/^HBUT-[A-Z0-9]{4}-[A-Z0-9]{4}$/)
      expect(spy).toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('按房主/加入者初始化在线状态和座位', () => {
    const host = createOnlineState({
      roomCode: 'hbut-2026',
      role: 'host',
      selfPeerId: 'peer-host'
    })
    const guest = createOnlineState({
      roomCode: 'hbut-2026',
      role: 'guest',
      selfPeerId: 'peer-guest'
    })

    expect(host).toMatchObject({
      mode: 'online_room',
      sessionId: 'HBUT2026',
      localPeerId: 'peer-host',
      localPlayer: 'black',
      hostPeerId: 'peer-host',
      onlineStatus: 'waiting_peer',
      players: {
        black: 'peer-host',
        white: ''
      }
    })
    expect(guest).toMatchObject({
      mode: 'online_room',
      sessionId: 'HBUT2026',
      localPeerId: 'peer-guest',
      localPlayer: 'white',
      hostPeerId: '',
      onlineStatus: 'connecting',
      players: {
        black: '',
        white: 'peer-guest'
      }
    })
  })

  it('匹配对局按大厅 peerId 固定黑白席位，避免进入 PK 房间后双方都等待', () => {
    const pair = resolveMatchPair('peer-z', 'peer-a')
    const guest = createOnlineState({
      roomCode: pair.roomCode,
      role: pair.role,
      selfPeerId: 'peer-z',
      strategy: 'hf-relay',
      match: pair
    })

    expect(pair.role).toBe('guest')
    expect(guest).toMatchObject({
      localPeerId: 'peer-z',
      localPlayer: 'white',
      hostPeerId: 'peer-a',
      remotePeerId: 'peer-a',
      players: {
        black: 'peer-a',
        white: 'peer-z'
      }
    })

    const connectedGuest = applyPeerJoined(guest, 'peer-a')
    expect(connectedGuest.onlineStatus).toBe('connected')
    expect(connectedGuest.players).toEqual({
      black: 'peer-a',
      white: 'peer-z'
    })
  })

  it('匹配对局绑定首个真实对手连接后不被后续 peer_join 覆盖', () => {
    const pair = resolveMatchPair('peer-a', 'peer-z')
    const host = createOnlineState({
      roomCode: pair.roomCode,
      role: pair.role,
      selfPeerId: 'peer-a',
      transportPeerId: 'transport-a',
      strategy: 'nostr',
      match: pair
    })

    const connected = applyPeerJoined(host, 'transport-z')
    const afterSpectator = applyPeerJoined(connected, 'transport-spectator')

    expect(connected.remotePeerId).toBe('transport-z')
    expect(afterSpectator.remotePeerId).toBe('transport-z')
    expect(afterSpectator.players).toEqual({
      black: 'peer-a',
      white: 'peer-z'
    })
  })

  it('同步落子时校验座位、手数和消息幂等', () => {
    let host = createOnlineState({
      roomCode: 'A100',
      role: 'host',
      selfPeerId: 'host-peer'
    })
    host = applyPeerJoined(host, 'guest-peer')

    const local = applyLocalMove(host, 7, 7, 'host-peer')
    expect(local.accepted).toBe(true)
    expect(local.message).toMatchObject({
      type: 'move',
      player: 'black',
      moveIndex: 0,
      senderId: 'host-peer'
    })

    const guestMove = {
      type: 'move',
      messageId: 'move-guest-1',
      roomCode: 'A100',
      row: 7,
      col: 8,
      player: 'white',
      moveIndex: 1,
      senderId: 'guest-peer'
    }
    const moved = applyRemoteMove(local.state, guestMove, 'guest-peer')
    expect(getCell(moved.board, 7, 8)).toBe('white')
    expect(moved.moves).toHaveLength(2)
    expect(moved.appliedMessageIds).toContain('move-guest-1')

    const duplicate = applyRemoteMove(moved, guestMove, 'guest-peer')
    expect(duplicate.moves).toHaveLength(2)
    expect(duplicate.lastError).toBe('')

    const illegalSeat = applyRemoteMove(local.state, {
      ...guestMove,
      messageId: 'move-guest-2',
      player: 'black',
      moveIndex: 1
    }, 'guest-peer')
    expect(illegalSeat.lastError).toBe('玩家身份不匹配')
    expect(illegalSeat.moves).toHaveLength(1)

    const stale = applyRemoteMove(local.state, {
      ...guestMove,
      messageId: 'move-guest-3',
      moveIndex: 0
    }, 'guest-peer')
    expect(stale.lastError).toBe('落子顺序已过期')
    expect(stale.moves).toHaveLength(1)

    const missingRoom = applyRemoteMove(local.state, {
      ...guestMove,
      messageId: 'move-guest-no-room',
      roomCode: ''
    }, 'guest-peer')
    expect(missingRoom.lastError).toBe('房间号不匹配')
    expect(missingRoom.moves).toHaveLength(1)
  })

  it('拒绝跨房间落子并把同一逻辑落子视为幂等', () => {
    let host = createOnlineState({
      roomCode: 'ROOM-A',
      role: 'host',
      selfPeerId: 'host-peer'
    })
    host = applyPeerJoined(host, 'guest-peer')
    host = applyLocalMove(host, 7, 7, 'host-peer').state

    const crossRoom = applyRemoteMove(host, {
      type: 'move',
      messageId: 'move-cross-room',
      roomCode: 'ROOM-B',
      row: 7,
      col: 8,
      player: 'white',
      moveIndex: 1,
      senderId: 'guest-peer'
    }, 'guest-peer')
    expect(crossRoom.lastError).toBe('房间号不匹配')
    expect(crossRoom.moves).toHaveLength(1)

    const moved = applyRemoteMove(host, {
      type: 'move',
      messageId: 'move-white-1-a',
      roomCode: 'ROOM-A',
      row: 7,
      col: 8,
      player: 'white',
      moveIndex: 1,
      senderId: 'guest-peer'
    }, 'guest-peer')
    const sameLogicalMove = applyRemoteMove(moved, {
      type: 'move',
      messageId: 'move-white-1-b',
      roomCode: 'ROOM-A',
      row: 7,
      col: 8,
      player: 'white',
      moveIndex: 1,
      senderId: 'guest-peer'
    }, 'guest-peer')
    expect(sameLogicalMove.moves).toHaveLength(2)
    expect(sameLogicalMove.lastError).toBe('')

    const conflict = applyRemoteMove(moved, {
      type: 'move',
      messageId: 'move-white-1-conflict',
      roomCode: 'ROOM-A',
      row: 8,
      col: 8,
      player: 'white',
      moveIndex: 1,
      senderId: 'guest-peer'
    }, 'guest-peer')
    expect(conflict.lastError).toBe('落子冲突，请等待房主同步')
    expect(conflict.moves).toHaveLength(2)
  })

  it('通过快照和重开消息恢复房间状态', () => {
    let host = createOnlineState({
      roomCode: 'SYNC',
      role: 'host',
      selfPeerId: 'host-peer'
    })
    host = applyPeerJoined(host, 'guest-peer')
    host = applyLocalMove(host, 7, 7, 'host-peer').state

    const guest = createOnlineState({
      roomCode: 'SYNC',
      role: 'guest',
      selfPeerId: 'guest-peer'
    })
    const snapshot = buildSnapshotMessage(host, 'host-peer')
    const syncedGuest = applySnapshotMessage(guest, snapshot, 'host-peer')

    expect(syncedGuest.localPeerId).toBe('guest-peer')
    expect(syncedGuest.localPlayer).toBe('white')
    expect(syncedGuest.hostPeerId).toBe('host-peer')
    expect(syncedGuest.moves).toHaveLength(1)
    expect(getCell(syncedGuest.board, 7, 7)).toBe('black')

    const restartMessage = buildRestartMessage(host, 'host-peer')
    const restartedGuest = applyRemoteRestart(syncedGuest, restartMessage, 'host-peer')
    expect(restartedGuest.moves).toEqual([])
    expect(restartedGuest.sessionId).toBe('SYNC')
    expect(restartedGuest.localPeerId).toBe('guest-peer')
    expect(restartedGuest.localPlayer).toBe('white')

    const crossRoomRestart = applyRemoteRestart(syncedGuest, {
      ...restartMessage,
      messageId: 'restart-cross-room',
      roomCode: 'OTHER'
    }, 'host-peer')
    expect(crossRoomRestart.moves).toHaveLength(1)
    expect(crossRoomRestart.lastError).toBe('房间号不匹配')
  })

  it('快照只接受同房间且目标匹配的房主同步', () => {
    const guest = createOnlineState({
      roomCode: 'TARGET',
      role: 'guest',
      selfPeerId: 'guest-peer'
    })
    const host = applyPeerJoined(
      createOnlineState({
        roomCode: 'TARGET',
        role: 'host',
        selfPeerId: 'host-peer'
      }),
      'guest-peer'
    )

    const targetOther = applySnapshotMessage(
      guest,
      buildSnapshotMessage(host, 'host-peer', 'other-peer'),
      'host-peer'
    )
    expect(targetOther.moves).toHaveLength(0)
    expect(targetOther.lastError).toBe('')

    const crossRoomSnapshot = applySnapshotMessage(
      guest,
      {
        ...buildSnapshotMessage(host, 'host-peer', 'guest-peer'),
        messageId: 'snapshot-cross-room',
        roomCode: 'OTHER',
        snapshot: {
          ...buildSnapshotMessage(host, 'host-peer', 'guest-peer').snapshot,
          sessionId: 'OTHER'
        }
      },
      'host-peer'
    )
    expect(crossRoomSnapshot.sessionId).toBe('TARGET')
    expect(crossRoomSnapshot.lastError).toBe('房间号不匹配')

    const syncedGuest = applySnapshotMessage(
      guest,
      buildSnapshotMessage(host, 'host-peer', 'guest-peer'),
      'host-peer'
    )
    const rogueHost = applyPeerJoined(
      createOnlineState({
        roomCode: 'TARGET',
        role: 'host',
        selfPeerId: 'rogue-peer'
      }),
      'guest-peer'
    )
    const forgedSnapshot = applySnapshotMessage(
      syncedGuest,
      buildSnapshotMessage(
        applyLocalMove(rogueHost, 7, 7, 'rogue-peer').state,
        'rogue-peer',
        'guest-peer'
      ),
      'rogue-peer'
    )
    expect(forgedSnapshot.hostPeerId).toBe('host-peer')
    expect(forgedSnapshot.moves).toHaveLength(0)
    expect(forgedSnapshot.lastError).toBe('只接受房主同步')
  })

  it('房主快照能携带指定加入者的白子席位', () => {
    const host = createOnlineState({
      roomCode: 'SEAT',
      role: 'host',
      selfPeerId: 'host-peer'
    })

    const snapshot = buildSnapshotMessage(host, 'host-peer', 'new-guest-peer')

    expect(snapshot.targetPeerId).toBe('new-guest-peer')
    expect(snapshot.snapshot.players).toEqual({
      black: 'host-peer',
      white: 'new-guest-peer'
    })
    expect(snapshot.snapshot.remotePeerId).toBe('new-guest-peer')
  })

  it('房主只接受首个白子加入，后续 peer 保持旁观不覆盖席位', () => {
    let host = createOnlineState({
      roomCode: 'SEAT',
      role: 'host',
      selfPeerId: 'host-peer'
    })

    host = applyPeerJoined(host, 'guest-one')
    const afterSecondJoin = applyPeerJoined(host, 'guest-two')
    const secondSnapshot = buildSnapshotMessage(afterSecondJoin, 'host-peer', 'guest-two')

    expect(afterSecondJoin.players.white).toBe('guest-one')
    expect(afterSecondJoin.remotePeerId).toBe('guest-one')
    expect(secondSnapshot.snapshot.players.white).toBe('guest-one')
    expect(secondSnapshot.snapshot.remotePeerId).toBe('guest-one')
  })

  it('连接等待超时后会在 HF、Nostr 和 tracker 之间多轮重试，最后才提示本地降级', () => {
    const host = createOnlineState({
      roomCode: 'TIME',
      role: 'host',
      selfPeerId: 'host-peer',
      strategy: 'nostr'
    })

    const timedOut = markOnlineTimeout(host)

    expect(nextOnlineStrategy('nostr')).toBe('torrent')
    expect(TRYSTERO_TORRENT_URL).toContain('@trystero-p2p/torrent')
    expect(timedOut.onlineStatus).toBe('retrying')
    expect(timedOut.onlineStrategy).toBe('torrent')
    expect(timedOut.connectionMessage).toContain('tracker 后备')
    expect(timedOut.sessionId).toBe('TIME')
    expect(timedOut.moves).toEqual([])

    const secondRetry = markOnlineTimeout(timedOut)
    expect(secondRetry.onlineStatus).toBe('retrying')
    expect(secondRetry.onlineStrategy).toBe('hf-relay')
    expect(secondRetry.connectionMessage).toContain('HF 中转')

    const fallbackFailed = markOnlineTimeout({
      ...secondRetry,
      onlineRetryAttempts: 5
    })
    expect(fallbackFailed.onlineStatus).toBe('failed')
    expect(fallbackFailed.onlineStrategy).toBe('hf-relay')
    expect(fallbackFailed.connectionMessage).toContain('公共信令连接超时')
    expect(fallbackFailed.moves).toEqual([])
  })

  it('使用 Trystero Nostr 适配器加入房间、收发消息并关闭连接', async () => {
    const calls = []
    const handlers = {}
    const room = {
      makeAction(actionId) {
        calls.push(['makeAction', actionId])
        return [
          (payload, targetPeer) => {
            calls.push(['send', payload, targetPeer])
            return Promise.resolve()
          },
          (handler) => {
            handlers.message = handler
          }
        ]
      },
      onPeerJoin(handler) {
        handlers.join = handler
      },
      onPeerLeave(handler) {
        handlers.leave = handler
      },
      leave() {
        calls.push(['leave'])
      }
    }
    const events = []
    const client = await createTrysteroGomokuRoom({
      roomCode: 'hbut-1234',
      importTrystero: () =>
        Promise.resolve({
          selfId: 'self-peer',
          joinRoom(config, roomId) {
            calls.push(['joinRoom', config, roomId])
            return room
          }
        }),
      onEvent: (event) => events.push(event)
    })

    expect(client.selfPeerId).toBe('self-peer')
    expect(client.strategy).toBe('nostr')
    expect(calls[0]).toEqual([
      'joinRoom',
      {
        appId: ONLINE_APP_ID,
        relayConfig: {
          urls: DEFAULT_NOSTR_RELAY_URLS
        }
      },
      'HBUT1234'
    ])
    expect(calls[1]).toEqual(['makeAction', 'gomoku'])

    handlers.join('peer-b')
    handlers.message({ type: 'hello', messageId: 'hello-1' }, 'peer-b')
    handlers.leave('peer-b')
    await client.send({ type: 'hello', messageId: 'hello-self' }, 'peer-b')
    client.close()

    expect(events).toEqual([
      { type: 'peer_join', peerId: 'peer-b' },
      { type: 'message', message: { type: 'hello', messageId: 'hello-1' }, peerId: 'peer-b' },
      { type: 'peer_leave', peerId: 'peer-b' }
    ])
    expect(calls.at(-2)).toEqual(['send', { type: 'hello', messageId: 'hello-self' }, 'peer-b'])
    expect(calls.at(-1)).toEqual(['leave'])
  })

  it('使用 HF 中转适配器加入房间、收发消息、轮询事件并关闭连接', async () => {
    const calls = []
    const events = []
    const fetchImpl = async (url, options = {}) => {
      const parsed = new URL(url)
      calls.push([parsed.pathname, options.method || 'GET', options.body || ''])
      if (parsed.pathname.endsWith('/join')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            room_code: 'ROOM1',
            peer_id: 'peer-a',
            cursor: 3,
            peers: ['peer-b', 'peer-a']
          })
        }
      }
      if (parsed.pathname.endsWith('/send')) {
        return {
          ok: true,
          json: async () => ({ success: true, event_id: 4, cursor: 4 })
        }
      }
      if (parsed.pathname.endsWith('/poll')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            cursor: 5,
            peers: ['peer-a', 'peer-b'],
            events: [
              {
                id: 5,
                type: 'message',
                peer_id: 'peer-b',
                message: { type: 'move', messageId: 'move-b' }
              }
            ]
          })
        }
      }
      if (parsed.pathname.endsWith('/leave')) {
        return {
          ok: true,
          json: async () => ({ success: true })
        }
      }
      throw new Error(`unexpected ${parsed.pathname}`)
    }

    const client = await createHfRelayGomokuRoom({
      roomCode: 'room-1',
      peerId: 'peer-a',
      baseUrl: 'https://mini-hbut-ocr-service.hf.space/api/gomoku-relay',
      fetchImpl,
      pollIntervalMs: 0,
      onEvent: (event) => events.push(event)
    })

    expect(client.selfPeerId).toBe('peer-a')
    expect(client.roomCode).toBe('ROOM1')
    expect(client.strategy).toBe('hf-relay')
    expect(events).toEqual([{ type: 'peer_join', peerId: 'peer-b' }])

    await client.send({ type: 'hello', messageId: 'hello-a' }, 'peer-b')
    await client.pollOnce()
    await client.close()

    const sendBody = JSON.parse(calls.find((item) => item[0].endsWith('/send'))[2])
    expect(sendBody).toEqual({
      room_code: 'ROOM1',
      peer_id: 'peer-a',
      target_peer_id: 'peer-b',
      message: { type: 'hello', messageId: 'hello-a' }
    })
    expect(calls.some((item) => item[0].endsWith('/poll'))).toBe(true)
    expect(calls.at(-1)[0]).toMatch(/\/leave$/)
    expect(events.at(-1)).toEqual({
      type: 'message',
      message: { type: 'move', messageId: 'move-b' },
      peerId: 'peer-b'
    })
  })

  it('HF 中转发送本端消息后不推进轮询游标，避免跳过未拉取的对手事件', async () => {
    const pollUrls = []
    const events = []
    const fetchImpl = async (url, options = {}) => {
      const parsed = new URL(url)
      if (parsed.pathname.endsWith('/join')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            room_code: 'ROOM1',
            peer_id: 'peer-a',
            cursor: 1,
            peers: ['peer-a']
          })
        }
      }
      if (parsed.pathname.endsWith('/send')) {
        return {
          ok: true,
          json: async () => ({ success: true, event_id: 3, cursor: 3 })
        }
      }
      if (parsed.pathname.endsWith('/poll')) {
        pollUrls.push(parsed)
        return {
          ok: true,
          json: async () => ({
            success: true,
            cursor: 3,
            peers: ['peer-a', 'peer-b'],
            events: [
              {
                id: 2,
                type: 'message',
                peer_id: 'peer-b',
                message: { type: 'move', messageId: 'move-b' }
              }
            ]
          })
        }
      }
      if (parsed.pathname.endsWith('/leave')) {
        return {
          ok: true,
          json: async () => ({ success: true })
        }
      }
      throw new Error(`unexpected ${parsed.pathname}`)
    }

    const client = await createHfRelayGomokuRoom({
      roomCode: 'room-1',
      peerId: 'peer-a',
      fetchImpl,
      pollIntervalMs: 0,
      onEvent: (event) => events.push(event)
    })

    await client.send({ type: 'hello', messageId: 'hello-a' })
    await client.pollOnce()
    await client.close()

    expect(pollUrls[0].searchParams.get('cursor')).toBe('1')
    expect(events).toContainEqual({
      type: 'message',
      message: { type: 'move', messageId: 'move-b' },
      peerId: 'peer-b'
    })
  })

  it('HF 中转轮询发现移动端 peer 过期后会用同一 peerId 自动重入房间并继续拉取事件', async () => {
    let joinAttempts = 0
    let pollAttempts = 0
    const events = []
    const fetchImpl = async (url, options = {}) => {
      const parsed = new URL(url)
      if (parsed.pathname.endsWith('/join')) {
        joinAttempts += 1
        return {
          ok: true,
          json: async () => ({
            success: true,
            room_code: 'ROOM1',
            peer_id: 'peer-a',
            cursor: joinAttempts === 1 ? 1 : 2,
            peers: joinAttempts === 1 ? ['peer-a'] : ['peer-a', 'peer-b']
          })
        }
      }
      if (parsed.pathname.endsWith('/poll')) {
        pollAttempts += 1
        if (pollAttempts === 1) {
          return {
            ok: false,
            status: 404,
            json: async () => ({ success: false, error: '房间或 peer 不存在' })
          }
        }
        return {
          ok: true,
          json: async () => ({
            success: true,
            cursor: 3,
            peers: ['peer-a', 'peer-b'],
            events: [
              {
                id: 3,
                type: 'message',
                peer_id: 'peer-b',
                message: { type: 'move', messageId: 'move-after-rejoin' }
              }
            ]
          })
        }
      }
      if (parsed.pathname.endsWith('/leave')) {
        return {
          ok: true,
          json: async () => ({ success: true })
        }
      }
      throw new Error(`unexpected ${parsed.pathname}`)
    }

    const client = await createHfRelayGomokuRoom({
      roomCode: 'room-1',
      peerId: 'peer-a',
      fetchImpl,
      pollIntervalMs: 0,
      onEvent: (event) => events.push(event)
    })

    await client.pollOnce()
    await client.close()

    expect(joinAttempts).toBe(2)
    expect(pollAttempts).toBe(2)
    expect(events).toContainEqual({ type: 'peer_join', peerId: 'peer-b' })
    expect(events).toContainEqual({
      type: 'message',
      message: { type: 'move', messageId: 'move-after-rejoin' },
      peerId: 'peer-b'
    })
  })
})
