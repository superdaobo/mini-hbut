// Original, brief UI transients. No samples, melodies, microphone or network.
const cues = { tap:[520,375,.055,'sine'], good:[760,840,.1,'sine'], combo:[900,1130,.12,'triangle'],
  fail:[180,85,.14,'triangle'], win:[1120,1180,.13,'sine'] }
export function createAudio({muted = false} = {}) {
  let ctx, master, dead = false
  const voices = new Set()
  async function unlock() {
    if (dead) return
    try {
      if (!ctx) {
        const C = globalThis.AudioContext || globalThis.webkitAudioContext
        if (!C) return
        ctx = new C(); master = ctx.createGain(); master.gain.value = muted ? 0 : .18
        master.connect(ctx.destination)
      }
      if (ctx.state === 'suspended') await ctx.resume()
    } catch { /* WebView policy: keep the game usable in silence. */ }
  }
  return { unlock, setMuted(value) { muted = Boolean(value)
    if(master && !dead) master.gain.setValueAtTime(muted ? 0 : .18, ctx.currentTime) },
    play(cue, strength = 1) {
      if(dead || muted || !ctx || ctx.state !== 'running' || !Object.hasOwn(cues,cue) || voices.size >= 12) return
      const [a,b,d,wave] = cues[cue], t = ctx.currentTime, gain = ctx.createGain(), voice = ctx.createOscillator()
      const v = Number.isFinite(strength) ? Math.max(.05,Math.min(1.5,strength)) : 1
      voice.type = wave; voice.frequency.setValueAtTime(a,t); voice.frequency.exponentialRampToValueAtTime(b,t + d)
      gain.gain.setValueAtTime(.0001,t); gain.gain.exponentialRampToValueAtTime(.35*v,t+.006)
      gain.gain.exponentialRampToValueAtTime(.0001,t+d)
      voice.connect(gain); gain.connect(master); voices.add(voice)
      voice.onended = () => { voices.delete(voice); voice.disconnect(); gain.disconnect() }
      voice.start(t); voice.stop(t+d+.01)
    },
    destroy() { if(dead) return; dead = true
      for(const v of voices) { try { v.stop() } catch { /* ended */ } }
      voices.clear(); master?.disconnect(); if(ctx) void ctx.close().catch(()=>{})
    }
  }
}
