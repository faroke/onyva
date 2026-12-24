type Child = Node | string | false | null | undefined
type Prop = string | boolean | null | undefined | ((event: Event) => unknown)

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Record<string, Prop> = {}, ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === 'function') node.addEventListener(key.slice(2), value)
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? '' : value)
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false))
  return node
}

export function $<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T
}
