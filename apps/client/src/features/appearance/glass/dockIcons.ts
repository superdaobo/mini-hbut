import type { LiquidTabKey } from '../../../composables/useLiquidDockPhysics'

// Both renderers use the same 24-point outlines. No serialization of the live DOM.
export const dockIcons: Record<LiquidTabKey, string> = {
  home: 'M3 10.8L12 3l9 7.8V21a1 1 0 0 1-1 1h-5.3a1 1 0 0 1-1-1v-5h-3.4v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V10.8z',
  schedule: 'M6.3 4.5h11.4a3.1 3.1 0 0 1 3.1 3.1v10.1a3.1 3.1 0 0 1-3.1 3.1H6.3a3.1 3.1 0 0 1-3.1-3.1V7.6a3.1 3.1 0 0 1 3.1-3.1zM7 2.8v3.5M17 2.8v3.5M3.2 9.3h17.6',
  notifications: 'M12 3.5a5.8 5.8 0 0 0-5.8 5.8v3.2c0 .8-.2 1.6-.6 2.3L4.3 17a1.3 1.3 0 0 0 1.1 2h13.2a1.3 1.3 0 0 0 1.1-2l-1.3-2.2a4.7 4.7 0 0 1-.6-2.3V9.3A5.8 5.8 0 0 0 12 3.5zM9.3 19a2.7 2.7 0 0 0 5.4 0',
  me: 'M16.1 8a4.1 4.1 0 1 1-8.2 0 4.1 4.1 0 1 1 8.2 0M4 20c1.8-3.6 4.7-5.5 8-5.5s6.2 1.9 8 5.5'
}
