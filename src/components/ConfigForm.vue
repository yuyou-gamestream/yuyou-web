<template>
  <div v-for="field in fields" :key="field.id" class="stack" style="gap: 4px">
    <label :for="field.id">{{ field.name }}</label>

    <select v-if="field.type === 'enum'" :id="field.id" v-model="values[field.id]">
      <option v-for="option in field.options ?? []" :key="option.value" :value="option.value">
        {{ option.label }}
      </option>
    </select>

    <input
      v-else-if="field.type === 'int'"
      :id="field.id"
      v-model.number="values[field.id]"
      type="number"
      :min="field.min"
      :max="field.max"
    />

    <div v-else-if="field.type === 'bool'" class="row" style="gap: 8px">
      <input :id="field.id" v-model="values[field.id]" type="checkbox" style="width: auto" />
      <span class="muted">启用</span>
    </div>

    <textarea
      v-else-if="field.type === 'text'"
      :id="field.id"
      v-model="values[field.id]"
      rows="2"
      class="mono"
    ></textarea>

    <input v-else :id="field.id" v-model="values[field.id]" />

    <span v-if="showDescription" class="muted">{{ field.description }}</span>
  </div>
</template>

<script setup lang="ts">
import type { ConfigField } from '../types'

/**
 * 字段由谁声明，这里就怎么渲染——网关不认识任何一个具体的键。
 *
 * `values` 是就地修改的（不是 v-model 到组件本身）：它是父组件的响应式对象，
 * 直接写它的属性就够了，多一层 emit 只会在"保存时用的是哪份值"上出错。
 *
 * `showDescription` 默认开：资源设置那一页依赖它解释字段，节点编辑那一页只要
 * 控件本身。
 */
withDefaults(
  defineProps<{ fields: ConfigField[]; values: Record<string, any>; showDescription?: boolean }>(),
  { showDescription: true },
)
</script>
