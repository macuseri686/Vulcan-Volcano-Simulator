<script setup lang="ts">
defineProps<{ prefix: string; layout: 'top' | 'right' }>()
const layouts = {
  top: [
    { x: 92, y: 110, size: 'large', r: 54, rotation: 0, classes: 'gear-clockwise' },
    { x: 104, y: 189, size: 'medium', r: 41, rotation: -5.15, classes: 'gear-counterclockwise gear-medium' },
    { x: 166, y: 120, size: 'small', r: 34, rotation: 20, classes: 'gear-counterclockwise gear-fast' },
  ],
  right: [
    { x: 848, y: 420, size: 'large', r: 54, rotation: 0, classes: 'gear-counterclockwise' },
    { x: 830, y: 342, size: 'medium', r: 41, rotation: 14.68, classes: 'gear-clockwise gear-medium' },
    { x: 835, y: 494, size: 'small', r: 34, rotation: 7.9, classes: 'gear-clockwise gear-fast' },
  ],
}
</script>
<template>
  <g class="gear-cluster" :class="`gear-cluster-${layout}`" :filter="`url(#${prefix}-metal-shadow)`">
    <path class="gear-mount" :d="layout === 'top' ? 'M92 110 166 120 104 189 92 110Z' : 'M848 420 830 342 835 494 848 420Z'" />
    <g v-for="g in layouts[layout]" :key="g.size" :transform="`translate(${g.x} ${g.y})`">
      <g class="gear" :class="g.classes">
        <use :href="`#${prefix}-gear-${g.size}`" :x="-g.r" :y="-g.r" :width="g.r * 2" :height="g.r * 2" :transform="`rotate(${g.rotation})`" />
      </g>
    </g>
  </g>
</template>
