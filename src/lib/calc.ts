// 金額欄的小計算機：支援整數的 + − × ÷，先乘除後加減。

const OPERATORS = ['+', '−', '×', '÷']

export function isOperator(ch: string): boolean {
  return OPERATORS.includes(ch)
}

/** 算出結果（四捨五入到整數）；算式不完整或不合法時回傳 null。 */
export function evaluate(expr: string): number | null {
  let s = expr.trim()
  while (s && isOperator(s[s.length - 1])) s = s.slice(0, -1) // 忽略尾端還沒打完的運算符號
  if (!s) return null

  const tokens = s.match(/\d+|[+−×÷]/g)
  if (!tokens || tokens.join('') !== s) return null

  // 第一輪：處理乘除，結果留在 terms；第二輪：把 terms 依加減號合起來。
  const terms: number[] = []
  const signs: number[] = []
  let pendingSign = 1
  let i = 0
  while (i < tokens.length) {
    if (isOperator(tokens[i])) return null // 開頭就是符號，或連續兩個符號
    let value = Number(tokens[i])
    i++
    while (i < tokens.length && (tokens[i] === '×' || tokens[i] === '÷')) {
      const next = tokens[i + 1]
      if (next === undefined || isOperator(next)) return null
      if (tokens[i] === '×') value *= Number(next)
      else {
        if (Number(next) === 0) return null
        value /= Number(next)
      }
      i += 2
    }
    terms.push(value)
    signs.push(pendingSign)
    if (i < tokens.length) {
      pendingSign = tokens[i] === '+' ? 1 : -1
      i++
    }
  }
  const total = terms.reduce((sum, value, index) => sum + signs[index] * value, 0)
  return Math.round(total)
}
