<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
const props = defineProps<{ titleId: string; closeable?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLElement | null>(null)
let previous: HTMLElement | null = null
const focusable = () => Array.from(dialog.value?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]') ?? []).filter(el => el.getClientRects().length > 0)
function onKey(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape' && props.closeable) { event.preventDefault(); emit('close') }
  if (event.key !== 'Tab') return
  const targets = focusable(), first = targets[0], last = targets[targets.length - 1]
  if (!first) { event.preventDefault(); return }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.value)) { event.preventDefault(); last.focus() }
  else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.value)) { event.preventDefault(); first.focus() }
}
onMounted(() => {
  previous = document.activeElement as HTMLElement | null
  const initial = dialog.value?.querySelector<HTMLElement>('[autofocus]:not(:disabled)')
  ;(initial ?? dialog.value)?.focus()
})
onBeforeUnmount(() => { if (previous?.isConnected) previous.focus() })
</script>

<template>
  <div class="modal-backdrop" @click.self="closeable && emit('close')">
    <div ref="dialog" class="modal-dialog" role="dialog" aria-modal="true" :aria-labelledby="titleId" tabindex="-1" @keydown="onKey"><slot /></div>
  </div>
</template>
