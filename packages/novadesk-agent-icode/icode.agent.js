// NovaDesk agent plugin for iCode (chrys).
//
// Connect-only: the Agents page ticks novadesk's models for iCode, connect()
// records the gateway and the ticked models in novadesk's staging file, and
// index.mjs (the Bun entry novadesk's plugin host runs) turns each ticked model
// into an iCode model profile. iCode's config dir depends on the OS and this
// file runs in moejs without fs access, hence the two layers.
export const agent = {
  id: "icode",
  name: "iCode",
  bin: "icode",
  config: "~/.novadesk-icode-agent.json",
  format: "json",
  icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAAKfElEQVR42u2dS1NbRxaAL1qwpHQlix1/RKuQmcRy/FT8VPx+JmTytJ04TycTO7YnAclIYFBeM/MzxI4/oD1FFdqxpLRiB53Tukd2+0rQ3eq+uuL2uVXfDkhVvg+1uvsIe56FZ/LNuRSQA/KT/5ibAepAY/Kfc01gbfKtuQ2gNfm2wGGkgBwJyB0pt3LvIEeRYwLHkRPISYFTSJFTaeXeFTiNnEHOCpxDziMXBEqV1qHS89ah95CLApeQy8gVgavINeQ6Zz7gBnITuSVwG7kzvwGsHXp/vgk0gPqhD+ZngHx2ppoDUl7cz+T07AQwDeIrQBOkt4FdgIH4gLeQtwUOIwXkSADIZyA+4ChyTOA4cgI5KXAKKXIqDKS/4jRyBjkrcA45j1wQKFUYyGcgPuCiwCXkMnJF4CpyDbnOmQ+4gdxEbgncRu4g7wt80GEXxLeBZvbDagWYBibiEO8DJWAFxLcB1pHeheRHIZ+B+IAPX9LO/qu6ApSyH1X96MW/MTsOFEB8A9juiCf5cclnID7go+o20Mh+XC0A41HJnwLKIH4LYCR/ZOQHfNxhCyhnP6lO2RQ/BuSBVRC/Q/JHVn7AJ9UdYDX7aTUPjJnKTwFFYL0jnuSPuvyATzusZz+rFoGUifwSsEnyD5x8BuI5m9nPayUgNcjLfpHkH2j5DMRzeATF7N3amE4AeXrZT4T8gLu1dSCv825/leQnRn7AvdoqMKWyzy/Tu/3EyefsZO/XysD4fgEUaJ+fSPkMxHO2gMJ+x7sNkp9Y+QFf1BqA3y+AEh3vJl4+Zzv7Za3U71ZvheQnXj4D+ZyV7IPahBjANN3qOSOfgfw2MC0Oc1RIvjPyu1SyX9VSHk7yNEm+U/IZyG8COQ/HuNok3yn5nHbm64W8hzN8NMbllnwG8neBGQ8HOEm+W/IDvlmoezi9S/Ldk89peDi6TfLdk89peji3T/Ldk88y3y6sefihDZLvnnzOhoef2CH57slnme8WWh5+VIvkuyc/FADJd00+y3zfDYDkuygfAziMAZB81+QLAZB8F+WzzEMeQAEDIPmuyRcCIPkuymeZH3gAwV/mIPnuyX8VAMl3Uj7L/AgB4N/kIfnuyccA3sEASL5r8oFFDIDkuyifZf7NAziKAZB81+QLAZB8F+WzzE88gGNCACTfJfmhAEi+a/JZ5lE3AJLvonwM4DgGYCg//OjKN31IvrZ8IQALv/k9AWj+5hsHQPJ15bPMYx7ACQzA8GW/bwAaL/tWAiD5OvKFACys+T0BaK75xgGQfF35LPMzD+CkEIDBG764n1GXH35GQH4oAMN3+yMRwAj/5vcNIF75LPOkG4CFrV7sAYz4y35PAPHLxwBOYQCG+/yRCGCE1/x+AcQsXwgggkMe19f88Bs+2RODfJZ5ygMI/oEl6yd8rq/54Xf70gCGL78bQOdf1bJ+vOv6mh/e6ikFMFz5LPOMB/CuEIDFs33X1/zwPl8awPDlM//ZCyEAw32+7GJH+v0Jv9hRCmC48pn/n24AFvb5sls9eQDJvtWTBjB8+RjAaQzAcJ8vu9JVCiDBV7rKAQxPvhCAhX2+7D5f6To3wVe6SgEMVz7zf+EBnMEAIh7mcP0+XxrA8OULAQxhksf1+3ylAIYrn/m/8gDOCgFEOMbl+n2+NIDhyw8FEPEMn+v3+UoBDFc+82e7AVg425cNcMZ9tq/72N7nSwOQyNd9FORjAOcwAMOzfdn0btxn+wMHYGmfrxbA3r/52gHI5QsBWDjbl41ux322P1AAFvf58gD2f9kfOIC95TN/jgdwHgMwPNuXze3HfbavHYDlfb40AMmaP1AA+8sXArAwty/70Ib0+2Ne86VBWF7z+wagseaH3/BJg+iVz/wyD+CCEIDB3L7sEztKAcS45isFYHHN7xGqueaH3+0rB/BKfigAw7l92ce1pN8f85ovDcDymt83gEeaAQhbPaUAXpfP/Eo3AAtz+7LP6ikHENOarxKAzTW/R6jmmh/e50sD6JWPAZQqLZVDHtP7fKUALB7y6O7zpf/DDc/2lQN4rBZAeJ+vFMDr8oMAQH5L5YTP9D5f+v2WT/h09/lKARic7SsFIJzw6e7zpV/fK5/5z3kA72EAEd/nqwRg83hXd5+vNLVrcLYv/frQ8a7uPl8pgNflA0sYgMLZvul9vlSI5bN93X2+cgADnu0rBSCc7evu86Vf3yuf+fM8gItCABHe5ysFYPFiRykAg7l93bN96deHLnZMnz3WfFF+KICI7/OlQizf6kn/e4Zz+7pn+0oBPLEYgFw+86vdAIZwn68cgKUrXaUADOb2dc/2lU72hCtdKwHsLx8DuIQBRHyfrxSAxft85aPdAef2dc/2lQN4aikAuXwhAIU/yGR6nx/1Ex7msH5QE5rbt/7z7Zztq/7mB9R4AJcxgIjv84cSgDDJY11QaG7f+s+3c7avI18IQOFPsSld5+5zpRt5AKExrsgCeBhhAOZn+zrymb/AA7giBBDhff5QArgfcQDC8a71n2/nbF9HfigAzTW/73WuxpVu5EFo7vNN13zTGb4ewaFhDuOf1yuf+YvdAAZY8/sGoHGlG3kAmvt80zXfdIavbwDCJI/xz+uVjwFcxQA01/y+t3kaV7pDCeCBhQAeagTwyGIAoTEuKwG8Ll8IYIA1f88AFG/1Ig9Ac59vuuabzvD1DWDWYgC98pn/ggdwDQOgP7wc10e0VQc4Td/wheULAZB8F+Uzf4kHcJ0HQPIdlN8NYL5F8p2Uz/zlbgAk30X5LL28DAHcwABIvmvyhQBIvovyWbrOA7iJAZB81+QLAZB8F+Wz9G88gFtCACTfJfmhAEi+a/JZ+vduACTfRfkYwG0MgOS7Jl8IgOS7KJ+l/+AB3JnfIPlOyuds8ADWSL6T8ln6z+U1D6Q3Sb6T8jlNHkCD5Dspn6X/Wm7wAOok30n5nLoH4meAXZLvnPxdYIYHkAfxbZLvlHxOO/3f5bwH4nNAk+Q7JZ+B/CaQ4wGkQHqF5Dsln1MBUh5/QPw00Cb5zshvp/9Xn/a6D8ifAPErJN8J+QzkrwATnviA/BKI3yb5iZe/DZS88APifaBB8hMtn9MAfK/fA9ILwBbJT6z8rfT/6wVvrwfEjwNlEL9D8hMnfwfkl4Fxb78HxE8BqyQ/UfIZiF8FpjyVB8TngXWSnxj560DeU31A/hiILwKbJP/Ay98EisCYp/OA/BRILwGbJP9Ayy8BKW+QB8TzCIogfp3kH8iX/eLA8l9GcLc2BuRB/CqwQ/IPxLt9/oYvr/2yv28I92pTIL0MbJH8kd7nl5Xf7WtHcL82DhRAfAPYJvkjdbzb4Ic80n2+lRC+qPkgvgSsgPQ2yY/1Vo9f7JT2PN6NNIQHtQlgGqiA+CbQBvG7JD/SMa42DnNU+JVuz61eHA+ITwE5EJ8HZkB6HWgATRC/BmyA+FaH7wUeIj8gP3ZZbIH4gJ+QRwKPkZ+RJwJPkWeLLZDfAumv+AX5FZkVmEPKSEXgOWepxf+JlQ5VgRqygCwKvECWkOWlFv+rHB3qyG/I7wJ/dNjgc/t8dJtP7/IBTj7Dx8e4+CTPy2EOw+dvRiBBxqt7XGsAAAAASUVORK5CYII=",
  notice:
    "在 novadesk 里勾选要加入 iCode 的模型；重开 iCode 或执行 /reload 后，在 iCode 的模型列表里选择 NovaDesk · 模型名。Disconnect 会移除插件添加的模型；如果 iCode 里某个智能体单独绑定了模型配置（model.profile_id），该绑定优先。",
}

// Returned keys are written into ~/.novadesk-icode-agent.json by novadesk.
// gateway.key must equal the gateway's agent key: novadesk uses it as the mark
// that the file is still novadesk's.
export function connect(input) {
  const gateway = (input && input.gateway) || {}
  const models = Array.isArray(input && input.models) ? input.models : []
  return {
    "gateway.url": gateway.url || "",
    "gateway.v1": gateway.v1 || "",
    "gateway.key": gateway.key || "",
    models: models.map((m) => ({
      id: m.id,
      name: m.name || m.id,
      context: typeof m.context === "number" ? m.context : 0,
      output: typeof m.output === "number" ? m.output : 0,
      images: m.images === true,
    })),
  }
}
