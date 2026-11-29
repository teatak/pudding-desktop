// 主区域顶部的 1px 外框分隔线：不拦截指针，避免覆盖原生小组件与网页内嵌页。
// 需放在与窗口同位同大的定位容器里。
export function ShellFrame() {
  return <div aria-hidden="true" className="pudding-shell-frame-ring-top" />;
}
