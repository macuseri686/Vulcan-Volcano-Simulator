<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId } from 'vue'
defineProps<{ heading: string; summary: string; facts?: { label: string; value: string }[] }>()
const id = useId()
const anchor = ref<HTMLElement | null>(null)
const tip = ref<HTMLElement | null>(null)
const open = ref(false)
const position = ref({ left: '0px', top: '0px' })
let hovered = false
let focused = false
async function show() {
  open.value = true
  await nextTick()
  if (!open.value || !anchor.value || !tip.value) return
  const a = anchor.value.getBoundingClientRect()
  const t = tip.value.getBoundingClientRect()
  const left = a.right + 12 + t.width <= innerWidth - 12 ? a.right + 12 : a.left - t.width - 12
  position.value = {
    left: `${Math.max(12, Math.min(left, innerWidth - t.width - 12))}px`,
    top: `${Math.max(12, Math.min(a.top, innerHeight - t.height - 12))}px`,
  }
  window.addEventListener('scroll', hide, true)
  window.addEventListener('resize', hide)
  window.addEventListener('keydown', onKey)
}
function hide() {
  open.value = false
  window.removeEventListener('scroll', hide, true)
  window.removeEventListener('resize', hide)
  window.removeEventListener('keydown', onKey)
}
function onKey(event: KeyboardEvent) { if (event.key === 'Escape') hide() }
function leave() { hovered = false; if (!focused) hide() }
function blur(event: FocusEvent) {
  if (anchor.value?.contains(event.relatedTarget as Node)) return
  focused = false
  if (!hovered) hide()
}
onBeforeUnmount(hide)
</script>

<template>
  <div ref="anchor" class="selection-hint"
    @mouseenter="hovered = true; show()" @mouseleave="leave"
    @focusin="focused = true; show()" @focusout="blur">
    <slot :described-by="open ? id : undefined" />
    <Teleport to="body">
      <div v-if="open" :id="id" ref="tip" role="tooltip" class="selection-tooltip" :style="position">
        <strong>{{ heading }}</strong>
        <p>{{ summary }}</p>
        <dl v-if="facts?.length"><div v-for="fact in facts" :key="fact.label"><dt>{{ fact.label }}</dt><dd>{{ fact.value }}</dd></div></dl>
      </div>
    </Teleport>
  </div>
</template>

<style>
.selection-hint { min-width: 0; }
.selection-hint > button { width: 100%; height: 100%; }
.selection-tooltip {
  position: fixed; z-index: 1000; width: 290px; max-width: calc(100vw - 24px);
  max-height: calc(100vh - 24px); overflow-y: auto;
  padding: 15px 17px; border: 2px solid #987644; border-radius: 5px;
  background: linear-gradient(135deg, #30271c, #17140f);
  box-shadow: 0 8px 24px #0009, inset 0 0 0 1px #d3ad6325;
  color: #d4c4a5; font: 14px/1.45 var(--f-display); pointer-events: none;
}
.selection-tooltip strong { color: #f0cd90; font-size: 17px; }
.selection-tooltip p { margin: 7px 0 0; }
.selection-tooltip dl { margin: 12px 0 0; border-top: 1px solid #705734; }
.selection-tooltip dl > div { margin-top: 8px; }
.selection-tooltip dt { color: #b69b70; font: 9px/1.5 var(--f-ui); text-transform: uppercase; letter-spacing: .06em; }
.selection-tooltip dd { margin: 2px 0 0; }
</style>
