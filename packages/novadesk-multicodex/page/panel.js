novadesk.ready.then(async () => {
  const options = await novadesk.options.get();
  const count = options.state?.instances?.length || 0;
  const zh = novadesk.theme?.lang?.startsWith("zh");
  document.getElementById("summary").textContent = zh
    ? `已管理 ${count} 个独立 Codex 实例。在侧栏 CXI for NovaDesk 中添加目录和选择模型。`
    : `${count} independent Codex homes. Open CXI for NovaDesk in the sidebar to manage them.`;
}).catch(() => { document.getElementById("summary").textContent = "Open CXI for NovaDesk in the sidebar."; });
