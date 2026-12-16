// 依「類型」與「分類」算出可選的分類與子分類，快速輸入與固定收支的表單共用。
import { computed, type Ref } from 'vue'
import { useAppStore } from '../stores/app'

export function useCategoryOptions(type: Ref<string>, category: Ref<string>) {
  const store = useAppStore()
  const mainCategories = computed(() => [
    ...new Set(store.categories.filter((c) => c.type === type.value).map((c) => c.category)),
  ])
  const subcategories = computed(() =>
    store.categories
      .filter((c) => c.type === type.value && c.category === category.value && c.subcategory)
      .map((c) => c.subcategory),
  )
  return { mainCategories, subcategories }
}
