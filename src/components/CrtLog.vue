<script setup lang="ts">
import { computed } from 'vue'
import { state } from '../sim/store'

const entries = computed(() => state.log.slice(0, 24))
</script>

<template>
  <section class="log">
    <div class="log-head">
      <h3>Activity</h3>
      <span>Latest first</span>
    </div>
    <div class="log-body">
      <div class="log-list" role="log" aria-label="Simulation activity" aria-live="polite">
        <p v-for="e in entries" :key="e.id" :class="'log-' + e.tone">
          <span class="ts">{{ e.time }}</span>
          <span class="msg">{{ e.text }}</span>
        </p>
        <p v-if="!entries.length" class="log-idle">Events will appear here when you begin.</p>
      </div>
    </div>
  </section>
</template>
