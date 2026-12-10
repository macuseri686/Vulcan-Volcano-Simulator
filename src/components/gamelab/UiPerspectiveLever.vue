<template>
  <button
    ref="leverEl"
    class="perspective-lever"
    :class="{ 'perspective-lever--dragging': dragging, 'perspective-lever--loading': loading }"
    type="button"
    :disabled="disabled || loading"
    :aria-label="label"
    :aria-busy="loading"
    :style="{ '--lever-pull': displayedPull }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="cancelPull"
    @lostpointercapture="cancelPull"
    @click="activateFromClick"
    @keydown.down.prevent="activateFromKeyboard"
    @keydown.enter.prevent="activateFromKeyboard"
    @keydown.space.prevent="activateFromKeyboard"
  >
    <span class="perspective-lever__groove perspective-lever__groove--left" aria-hidden="true" />
    <span class="perspective-lever__groove perspective-lever__groove--right" aria-hidden="true" />
    <span class="perspective-lever__label" aria-hidden="true">
      <span>{{ actionText }}</span><kbd v-if="!loading">{{ shortcut }}</kbd>
    </span>
    <span class="perspective-lever__perspective" aria-hidden="true">
      <span class="perspective-lever__assembly">
        <span class="perspective-lever__arm perspective-lever__arm--left" />
        <span class="perspective-lever__arm perspective-lever__arm--right" />
        <span class="perspective-lever__shaft" />
      </span>
    </span>
    <span class="perspective-lever__threshold" aria-hidden="true" />
  </button>
</template>

<script setup lang="ts">
// Local copy of Gamelab's ui/UiPerspectiveLever.vue. Source remains read-only.
// Keep the original perspective hardware and 38px / 62% pull interaction;
// replace creation credits with the simulation action and keyboard shortcut.
import { computed, ref, watch } from 'vue'
const props = withDefaults(defineProps<{
  disabled?: boolean
  loading?: boolean
  label: string
  actionText: string
  shortcut?: string
}>(), { disabled: false, loading: false, shortcut: '' })
const emit = defineEmits<{ (event: 'activate'): void }>()
const leverEl = ref<HTMLButtonElement | null>(null)
const dragging = ref(false)
const pull = ref(0)
let startY = 0
let activePointerId: number | null = null
let pointerMoved = false
let suppressClick = false
const displayedPull = computed(() => props.loading ? 1 : pull.value)
watch(() => props.loading, loading => {
  if (!loading) { cancelPull(); pull.value = 0 }
})

function onPointerDown(event: PointerEvent) {
  if (props.disabled || props.loading || event.button !== 0) return
  dragging.value = true
  startY = event.clientY
  activePointerId = event.pointerId
  pointerMoved = false
  suppressClick = false
  leverEl.value?.setPointerCapture(event.pointerId)
}
function onPointerMove(event: PointerEvent) {
  if (!dragging.value || event.pointerId !== activePointerId) return
  const distance = event.clientY - startY
  pointerMoved ||= Math.abs(distance) > 4
  pull.value = Math.max(0, Math.min(1, distance / 38))
}
function onPointerUp(event: PointerEvent) {
  if (!dragging.value || event.pointerId !== activePointerId) return
  const activated = pull.value >= .62
  suppressClick = pointerMoved
  dragging.value = false
  activePointerId = null
  leverEl.value?.releasePointerCapture(event.pointerId)
  if (activated && !props.disabled && !props.loading) {
    pull.value = 1
    emit('activate')
  } else pull.value = 0
}
function activateFromClick() {
  if (suppressClick) { suppressClick = false; return }
  activateFromKeyboard()
}
function cancelPull() {
  // A normal release also loses capture; retain click suppression in that case.
  if (!dragging.value) return
  dragging.value = false
  activePointerId = null
  pointerMoved = false
  suppressClick = true
  pull.value = 0
}
function activateFromKeyboard() {
  if (props.disabled || props.loading) return
  pull.value = 1
  emit('activate')
}
</script>

<style scoped>
.perspective-lever {
  --lever-pull: 0;
  position: relative; width: 190px; height: 82px; flex: 0 0 190px;
  padding: 0; touch-action: none; cursor: grab; border: 0; border-radius: 0;
  outline: none; background: transparent; box-shadow: none; user-select: none;
}
.perspective-lever:active, .perspective-lever--dragging { cursor: grabbing; }
.perspective-lever:disabled { cursor: default; opacity: 1; }
.perspective-lever__groove {
  position: absolute; z-index: 1; top: 13px; width: 18px; height: 64px;
  border: 1px solid #111210; border-radius: 9px;
  background: linear-gradient(90deg, #111210, #292b28 48%, #090a09);
  box-shadow: inset 3px 0 5px rgba(0,0,0,.9), inset -1px 0 0 rgba(255,255,255,.13), 0 1px 0 rgba(255,255,255,.32);
}
.perspective-lever__groove--left { left: 16px; }
.perspective-lever__groove--right { right: 16px; }
.perspective-lever__label {
  position: absolute; z-index: 1; top: 44px; right: 32px; left: 32px;
  display: flex; align-items: center; justify-content: center; gap: 9px;
  color: #eadcc0; font-size: 11px; font-weight: 800; letter-spacing: .06em;
  line-height: 18px; text-transform: uppercase; text-shadow: 0 1px 2px #000;
  pointer-events: none;
}
.perspective-lever__label kbd { color: #dfb872; }
.perspective-lever__perspective {
  position: absolute; z-index: 2; inset: 0; perspective: 220px;
  perspective-origin: 50% 35%; pointer-events: none;
}
.perspective-lever__assembly {
  position: absolute; top: 2px; right: 8px; left: 8px; height: 76px;
  transform: rotateX(calc(var(--lever-pull) * -72deg));
  transform-origin: 50% 42px; transform-style: preserve-3d;
  transition: transform 180ms cubic-bezier(.22,.8,.28,1);
}
.perspective-lever--dragging .perspective-lever__assembly { transition: none; }
.perspective-lever__arm {
  position: absolute; z-index: 1; top: 12px; width: 11px; height: 54px;
  border: 1px solid #47453f; border-radius: 0 0 7px 7px;
  background: linear-gradient(180deg, transparent 0 52%, rgba(18,18,16,.22) 70%, rgba(7,8,7,.92) 100%),
    linear-gradient(90deg, #57544b, #d0c5a3 44%, #827a68 72%, #393832);
  box-shadow: inset 1px 0 0 rgba(255,255,255,.35), inset -1px 0 0 rgba(0,0,0,.42);
  transform: translateZ(14px) rotateX(-22deg); transform-origin: 50% 0; transform-style: preserve-3d;
}
.perspective-lever__arm--left { left: 11px; }
.perspective-lever__arm--right { right: 11px; }
.perspective-lever__shaft {
  position: absolute; z-index: 2; top: 0; right: 0; left: 0; height: 24px;
  border: 1px solid #4c4941; border-radius: 11px;
  background: linear-gradient(180deg, hsl(43 18% 80%), hsl(42 14% 68%) 38%, hsl(40 12% 48%) 72%, hsl(38 10% 38%));
  box-shadow: inset 0 2px 0 rgba(255,250,225,.42), inset 0 -2px 2px rgba(34,32,27,.58), 0 3px 4px rgba(0,0,0,.55);
  transform: translateZ(14px) rotateX(calc(var(--lever-pull) * 72deg));
  transform-origin: 50% 50%; transform-style: preserve-3d;
  transition: transform 180ms cubic-bezier(.22,.8,.28,1);
}
.perspective-lever__shaft::before {
  content: ''; position: absolute; inset: 3px 5px 7px; border-radius: 8px;
  background: linear-gradient(180deg, rgba(255,250,225,.56), rgba(255,250,225,.04));
  transform: translateZ(2px);
}
.perspective-lever__shaft::after {
  content: ''; position: absolute; top: 7px; left: 50%; width: 24px; height: 8px;
  border-top: 2px solid rgba(61,58,50,.5); border-bottom: 2px solid rgba(61,58,50,.5);
  box-shadow: inset 0 2px 0 rgba(255,250,225,.32), 0 2px 0 rgba(255,250,225,.32);
  transform: translateX(-50%) translateZ(3px);
}
.perspective-lever--dragging .perspective-lever__shaft { transition: none; }
.perspective-lever__threshold {
  position: absolute; z-index: 0; right: 78px; bottom: 3px; left: 78px; height: 3px;
  border-radius: 2px; background: rgba(69,243,196,calc(.16 + (var(--lever-pull) * .84)));
  box-shadow: 0 0 calc(var(--lever-pull) * 8px) rgba(69,243,196,.82); pointer-events: none;
}
.perspective-lever:focus-visible { outline: 2px solid #dfb872; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  .perspective-lever__assembly, .perspective-lever__shaft { transition: none; }
}
</style>
