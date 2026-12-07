<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: number | null | undefined
  disabled?: boolean
  required?: boolean
  placeholder?: string
  min?: number
  max?: number
}>(), {
  disabled: false,
  required: false,
  placeholder: '0',
})

const emit = defineEmits<{
  'update:modelValue': [value: number]
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const isFocused = ref(false)
const emptyWhileFocused = ref(false)

const fmt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })

function formatDigits(val: number | null | undefined): string {
  const num = Number(val ?? 0)
  if (!Number.isFinite(num) || num === 0) return ''
  return fmt.format(Math.trunc(Math.abs(num)))
}

const displayValue = computed(() => {
  if (isFocused.value && emptyWhileFocused.value) return ''
  const num = Number(props.modelValue ?? 0)
  if (!Number.isFinite(num) || num === 0) {
    return isFocused.value ? '' : '0'
  }
  return formatDigits(num)
})

function clamp(val: number): number {
  let out = Math.max(0, Math.trunc(val))
  if (typeof props.min === 'number' && Number.isFinite(props.min) && out > 0) {
    out = Math.max(Math.trunc(props.min), out)
  }
  if (typeof props.max === 'number' && Number.isFinite(props.max)) {
    out = Math.min(Math.trunc(props.max), out)
  }
  return out
}

function handleFocus(e: FocusEvent) {
  isFocused.value = true
  const num = Number(props.modelValue ?? 0)
  emptyWhileFocused.value = !Number.isFinite(num) || num === 0
  const el = e.target as HTMLInputElement
  void nextTick(() => {
    if (el && el.value) el.select()
  })
}

function handleBlur() {
  isFocused.value = false
  emptyWhileFocused.value = false
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key !== 'Backspace') return
  const el = e.target as HTMLInputElement
  const start = el.selectionStart ?? 0
  const end = el.selectionEnd ?? 0
  if (start === end && start > 0 && el.value[start - 1] === '.') {
    e.preventDefault()
    // Remove the digit immediately before the thousand-separator dot
    const before = el.value.slice(0, Math.max(0, start - 2))
    const after = el.value.slice(start)
    const digitsBefore = before.replace(/\D/g, '').length
    const digitsOnly = (before + after).replace(/\D/g, '')
    applyFormattedValue(el, digitsOnly, digitsBefore)
  }
}

function handleInput(e: Event) {
  const el = e.target as HTMLInputElement
  const raw = el.value
  const cursor = el.selectionStart ?? raw.length
  const digitsBeforeCursor = raw.slice(0, cursor).replace(/\D/g, '').length
  const digitsOnly = raw.replace(/\D/g, '')
  applyFormattedValue(el, digitsOnly, digitsBeforeCursor)
}

function applyFormattedValue(el: HTMLInputElement, digitsOnly: string, digitsBeforeCursor: number) {
  if (!digitsOnly) {
    emptyWhileFocused.value = true
    el.value = ''
    emit('update:modelValue', 0)
    return
  }

  emptyWhileFocused.value = false
  const parsed = Number.parseInt(digitsOnly, 10)
  const safeNum = Number.isFinite(parsed) ? clamp(parsed) : 0
  const formatted = safeNum === 0 ? '' : fmt.format(safeNum)

  emit('update:modelValue', safeNum)

  void nextTick(() => {
    if (!inputRef.value) return
    inputRef.value.value = formatted
    if (!formatted) return
    // Restore caret after the same number of digits
    let seen = 0
    let newPos = 0
    for (let i = 0; i < formatted.length; i += 1) {
      if (seen >= digitsBeforeCursor) break
      if (/\d/.test(formatted[i] || '')) seen += 1
      newPos = i + 1
    }
    if (digitsBeforeCursor === 0) newPos = 0
    inputRef.value.setSelectionRange(newPos, newPos)
  })
}
</script>

<template>
  <input
    ref="inputRef"
    type="text"
    inputmode="numeric"
    autocomplete="off"
    :value="displayValue"
    :disabled="disabled"
    :required="required"
    :placeholder="placeholder"
    @focus="handleFocus"
    @blur="handleBlur"
    @keydown="handleKeydown"
    @input="handleInput"
  />
</template>
