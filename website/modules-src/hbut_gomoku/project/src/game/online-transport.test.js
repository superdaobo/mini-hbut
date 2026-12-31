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

describe('legacy relay and lobby interoperability', () => {
  it('HF 中转发送遇到短暂失败会重试，避免移动网络抖动直接断开对局', async () => {
    let sendAttempts = 0
    const fetchImpl = async (url) => {
      const parsed = new URL(url)
      if (parsed.pathname.endsWith('/join')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            room_code: 'ROOM1',
            peer_id: 'peer-a',
            cursor: 1,
            peers: ['peer-a', 'peer-b']
          })
        }
      }
      if (parsed.pathname.endsWith('/send')) {
        sendAttempts += 1
        if (sendAttempts === 1) {
          return {
            ok: false,
            status: 503,
            json: async () => ({ success: false, error: '服务临时不可用' })
          }
        }
        return {
          ok: true,
          json: async () => ({ success: true, event_id: 2, cursor: 2 })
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
      pollIntervalMs: 0
    })

    await client.send({ type: 'move', messageId: 'retry-send' }, 'peer-b')
    await client.close()

    expect(sendAttempts).toBe(2)
  })

  it('兼容新版 Trystero makeAction 对象返回值', async () => {
    const calls = []
    const handlers = {}
    const room = {
      makeAction(actionId) {
        calls.push(['makeAction', actionId])
        return {
          send(payload, targetPeer) {
            calls.push(['send', payload, targetPeer])
            return Promise.resolve()
          },
          get onMessage() {
            return handlers.message || null
          },
          set onMessage(handler) {
            handlers.message = handler
          }
        }
      },
      get onPeerJoin() {
        return handlers.join || null
      },
      set onPeerJoin(handler) {
        handlers.join = handler
      },
      get onPeerLeave() {
        return handlers.leave || null
      },
      set onPeerLeave(handler) {
        handlers.leave = handler
      },
      leave() {
        calls.push(['leave'])
      }
    }
    const events = []

    const client = await createTrysteroGomokuRoom({
      roomCode: 'object-api',
      importTrystero: () =>
        Promise.resolve({
          selfId: 'object-peer',
          joinRoom() {
            return room
          }
        }),
      onEvent: (event) => events.push(event)
    })

    handlers.message({ type: 'hello', messageId: 'object-hello' }, { peerId: 'peer-b' })
    handlers.join({ peerId: 'peer-c' })
    handlers.leave({ peerId: 'peer-c' })
    await client.send({ type: 'hello', messageId: 'object-self' }, 'peer-b')
    client.close()

    expect(client.selfPeerId).toBe('object-peer')
    expect(calls[0]).toEqual(['makeAction', 'gomoku'])
    expect(events).toEqual([
      { type: 'message', message: { type: 'hello', messageId: 'object-hello' }, peerId: 'peer-b' },
      { type: 'peer_join', peerId: 'peer-c' },
      { type: 'peer_leave', peerId: 'peer-c' }
    ])
    expect(calls.at(-2)).toEqual([
      'send',
      { type: 'hello', messageId: 'object-self' },
      { target: 'peer-b' }
    ])
    expect(calls.at(-1)).toEqual(['leave'])
  })

  it('新版 Trystero 对象 API 缺少 send 时创建阶段直接失败', async () => {
    const room = {
      makeAction() {
        return {
          set onMessage(handler) {
            this.messageHandler = handler
          }
        }
      },
      onPeerJoin() {},
      onPeerLeave() {},
      leave() {}
    }

    await expect(createTrysteroGomokuRoom({
      roomCode: 'bad-object-api',
      importTrystero: () =>
        Promise.resolve({
          selfId: 'object-peer',
          joinRoom() {
            return room
          }
        })
    })).rejects.toThrow('Trystero 消息通道不可用')
  })

  it('兼容新版 Trystero 对象 API 的函数式 onMessage 注册', async () => {
    const handlers = {}
    const room = {
      makeAction() {
        return {
          send() {
            return Promise.resolve()
          },
          onMessage(handler) {
            handlers.message = handler
          }
        }
      },
      onPeerJoin(handler) {
        handlers.join = handler
      },
      onPeerLeave(handler) {
        handlers.leave = handler
      },
      leave() {}
    }
    const events = []

    await createTrysteroGomokuRoom({
      roomCode: 'function-message-api',
      importTrystero: () =>
        Promise.resolve({
          selfId: 'object-peer',
          joinRoom() {
            return room
          }
        }),
      onEvent: (event) => events.push(event)
    })

    handlers.message({ type: 'hello' }, { peerId: 'peer-fn' })

    expect(events).toEqual([
      { type: 'message', message: { type: 'hello' }, peerId: 'peer-fn' }
    ])
  })

  it('使用 Trystero torrent 适配器加入 tracker 后备房间', async () => {
    const calls = []
    const room = {
      makeAction() {
        return [() => Promise.resolve(), () => {}]
      },
      onPeerJoin() {},
      onPeerLeave() {},
      leave() {}
    }

    const client = await createTrysteroGomokuRoom({
      roomCode: 'hbut-bak',
      strategy: 'torrent',
      importTrystero: () =>
        Promise.resolve({
          selfId: 'torrent-peer',
          joinRoom(config, roomId) {
            calls.push(['joinRoom', config, roomId])
            return room
          }
        })
    })

    expect(client.selfPeerId).toBe('torrent-peer')
    expect(client.strategy).toBe('torrent')
    expect(calls[0]).toEqual([
      'joinRoom',
      {
        appId: ONLINE_APP_ID,
        relayConfig: {
          urls: DEFAULT_TORRENT_TRACKER_URLS
        }
      },
      'HBUTBAK'
    ])
  })

  it('保留未知策略输入的本地安全默认值', () => {
    const state = createOnlineState({
      roomCode: 'SAFE',
      role: 'guest',
      selfPeerId: 'peer-safe',
      strategy: 'unknown'
    })

    expect(state.onlineStrategy).toBe('nostr')
  })

  it('默认 Nostr relay 排除当前会稳定拒绝或关闭连接的节点', () => {
    expect(DEFAULT_NOSTR_RELAY_URLS).not.toContain('wss://relay.damus.io')
    expect(DEFAULT_NOSTR_RELAY_URLS).not.toContain('wss://nostr.wine')
    expect(DEFAULT_NOSTR_RELAY_URLS).not.toContain('wss://relay.nostr.band')
    expect(DEFAULT_NOSTR_RELAY_URLS.length).toBeGreaterThanOrEqual(2)
  })

  it('连接等待超时后兼容无策略旧状态的本地降级入口', () => {
    const host = createOnlineState({
      roomCode: 'OLD',
      role: 'host',
      selfPeerId: 'host-peer'
    })
    const timedOut = markOnlineTimeout({
      ...host,
      onlineStrategy: ''
    })

    expect(timedOut.onlineStatus).toBe('failed')
    expect(timedOut.connectionMessage).toContain('公共信令连接超时')
    expect(timedOut.sessionId).toBe('OLD')
    expect(timedOut.moves).toEqual([])
  })

  it('维护匹配大厅在线人数和排队人数', () => {
    let lobby = createMatchmakingState({
      selfPeerId: 'self-peer'
    })

    lobby = applyLobbyMessage(lobby, buildLobbyPresenceMessage({
      selfPeerId: 'peer-a',
      queued: false
    }), 'peer-a')
    lobby = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-b'
    }), 'peer-b')

    expect(MATCHMAKING_ROOM_CODE).toBe('HBUTGOMOKUMATCH')
    expect(getMatchmakingOnlineCount(lobby)).toBe(3)
    expect(getMatchmakingQueueCount(lobby)).toBe(1)

    lobby = applyLobbyMessage(lobby, {
      type: 'lobby_cancel',
      messageId: 'cancel-peer-b',
      senderId: 'peer-b'
    }, 'peer-b')

    expect(getMatchmakingOnlineCount(lobby)).toBe(3)
    expect(getMatchmakingQueueCount(lobby)).toBe(0)
  })

  it('使用统一取消消息退出匹配队列，避免大厅保留脏排队状态', () => {
    let lobby = createMatchmakingState({
      selfPeerId: 'peer-a'
    })
    lobby = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-a'
    }), 'peer-a')
    lobby = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-z'
    }), 'peer-z')

    const canceled = applyLobbyMessage(lobby, buildCancelMessage({
      selfPeerId: 'peer-a'
    }), 'peer-a')

    expect(canceled.match).toBe(null)
    expect(canceled.selfQueued).toBe(false)
    expect(canceled.peers['peer-a'].queued).toBe(false)
    expect(getMatchmakingQueueCount(canceled)).toBe(0)
  })

  it('本机进入匹配队列时会和已有排队玩家生成同一个 PK 房间', () => {
    let lobby = createMatchmakingState({
      selfPeerId: 'peer-z'
    })
    lobby = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-a'
    }), 'peer-a')

    const queued = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-z'
    }), 'peer-z')
    const localPair = resolveMatchPair('peer-z', 'peer-a')
    const remotePair = resolveMatchPair('peer-a', 'peer-z')

    expect(queued.selfQueued).toBe(false)
    expect(queued.match).toMatchObject({
      roomCode: localPair.roomCode,
      role: 'guest',
      opponentPeerId: 'peer-a'
    })
    expect(localPair.roomCode).toBe(remotePair.roomCode)
    expect(localPair.role).toBe('guest')
    expect(remotePair.role).toBe('host')
  })

  it('匹配大厅忽略超过活跃窗口的旧排队 peer，避免配到已经离开的对手', () => {
    const now = Date.now()
    let lobby = createMatchmakingState({
      selfPeerId: 'peer-z'
    })
    lobby = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-old',
      sentAt: now - 60_000
    }), 'peer-old')

    const queued = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-z',
      sentAt: now
    }), 'peer-z')

    expect(queued.selfQueued).toBe(true)
    expect(queued.match).toBe(null)
    expect(getMatchmakingQueueCount(queued)).toBe(1)
  })

  it('匹配大厅收到活跃排队心跳后可以正常生成 PK 对局', () => {
    const now = Date.now()
    let lobby = createMatchmakingState({
      selfPeerId: 'peer-z'
    })
    lobby = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-a',
      sentAt: now - 60_000
    }), 'peer-a')
    lobby = applyLobbyMessage(lobby, buildLobbyPresenceMessage({
      selfPeerId: 'peer-a',
      queued: true,
      sentAt: now
    }), 'peer-a')

    const queued = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-z',
      sentAt: now
    }), 'peer-z')
    const pair = resolveMatchPair('peer-z', 'peer-a')

    expect(queued.selfQueued).toBe(false)
    expect(queued.match).toMatchObject({
      roomCode: pair.roomCode,
      opponentPeerId: 'peer-a'
    })
  })

  it('收到对手排队消息时如果自己已在队列中会直接生成 PK 对局', () => {
    let lobby = createMatchmakingState({
      selfPeerId: 'peer-a'
    })
    lobby = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-a'
    }), 'peer-a')

    const matched = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-z'
    }), 'peer-z')

    expect(matched.match).toMatchObject({
      role: 'host',
      opponentPeerId: 'peer-z'
    })
    expect(matched.match.roomCode).toMatch(/^PK[A-Z0-9]{10}$/)
  })

  it('取消匹配或匹配对手离开时清理旧 PK 对局', () => {
    let lobby = createMatchmakingState({
      selfPeerId: 'peer-a'
    })
    lobby = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-a'
    }), 'peer-a')
    lobby = applyLobbyMessage(lobby, buildQueueMessage({
      selfPeerId: 'peer-z'
    }), 'peer-z')
    expect(lobby.match).toMatchObject({
      opponentPeerId: 'peer-z'
    })

    const canceled = applyLobbyMessage(lobby, {
      type: 'lobby_cancel',
      messageId: 'cancel-self-after-match',
      senderId: 'peer-a'
    }, 'peer-a')
    expect(canceled.match).toBe(null)

    const opponentLeft = applyLobbyMessage(lobby, {
      type: 'lobby_leave',
      messageId: 'leave-opponent-after-match',
      senderId: 'peer-z'
    }, 'peer-z')
    expect(opponentLeft.match).toBe(null)
  })

  it('只接受匹配双方发出的开始对局消息', () => {
    const pair = resolveMatchPair('peer-a', 'peer-z')
    let lobby = createMatchmakingState({
      selfPeerId: 'peer-z'
    })

    const accepted = applyLobbyMessage(
      lobby,
      buildMatchStartMessage(pair, 'peer-a'),
      'peer-a'
    )
    expect(accepted.match).toMatchObject({
      roomCode: pair.roomCode,
      role: 'guest',
      opponentPeerId: 'peer-a'
    })

    lobby = createMatchmakingState({
      selfPeerId: 'peer-z'
    })
    const rejected = applyLobbyMessage(
      lobby,
      {
        ...buildMatchStartMessage(pair, 'peer-x'),
        senderId: 'peer-x',
        hostPeerId: 'peer-x'
      },
      'peer-x'
    )
    expect(rejected.match).toBe(null)
    expect(rejected.lastError).toBe('匹配发起者不在对局双方中')
  })
})
