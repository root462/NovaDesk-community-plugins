# Histórico de alterações
## 0.3.4 — 2026.12.15

- Corrige o botão «Ver diálogo original e contexto» nas evidências do cartão para abrir o trecho correspondente e restaura os estilos ausentes de links de citação e do paginador nas versões públicas.

## 0.3.3 — 2026.12.15

- Os cartões de revisão agora começam por um julgamento claro, não pelo resumo do evento; o evento concreto virou a primeira frase do texto. O cartão se abre no próprio lugar e mostra por que acontece, as evidências e os detalhes. Saem o painel lateral, a contagem de fontes, «Conferir» e o ornamento lateral em meia-lua.
- A página inicial retira o título «Vozes» para os cartões começarem mais acima; «Ferramentas e ambiente» fica logo antes do escopo.
- Os rótulos e critérios de direção foram reescritos em linguagem simples («O que sustenta o julgamento» / «Outra explicação»). As instruções pedem uma posição imparcial, mas uma conclusão explícita quando a evidência basta, e chamar a IA pelo termo habitual do idioma de saída, sem «isso» para se referir a ela.
- A tela de espera atualiza a cada 0,4 s, distingue verificação de leitura, mostra a fase atual do agente de origem e o estado de cada fonte, e indica organização, síntese, polimento e salvamento.
- A seção Vozes da página inicial agora mistura cartões de IA e de amigos quase por igual. O subtítulo e o formulário de adicionar cartão foram removidos, e em telas largas os cartões ocupam toda a altura disponível.
- As cápsulas de período e de modelo agora têm a mesma largura, as bússolas das oito civilizações ganharam mais detalhes, e no DSH voltou a ser possível mover a janela arrastando a área superior do título.
- Mostra o progresso de leitura enquanto os registros locais são lidos. A contagem é feita no próprio computador e não adiciona chamadas ao modelo.
- Os provedores de plugin autenticados do `plugin-providers.json` do NovaDesk agora são mesclados com `providers.json` na lista de provedores de resumo.

## 0.3.2 — 2026.12.12

- Depois de interromper uma revisão, o painel acompanha corretamente o progresso da próxima revisão iniciada.
- Agora é possível interromper uma análise em andamento sem salvar resultados parciais e reiniciar imediatamente. Em caso de falha, detalhes seguros de diagnóstico (etapa, status HTTP ou código de erro) aparecem sob a mensagem.
- Na página inicial, as figuras viram-se e continuam a fugir quando o ponteiro as segue. Depois regressam devagar ao lugar.
- Agradecemos a @Clever530 pela implementação original e pelos testes de interrupção e diagnóstico.

## 0.3.1 — 2026.12.10

- As referências são conferidas com o texto original antes de salvar. Se o registro de alterações não estiver disponível no idioma escolhido, ele aparece em inglês.
- Garante que a pasta de exportações exista antes de abri-la e recorre à própria pasta caso o arquivo alvo não exista mais.
- Adiciona suporte completo ao coreano (`한국어`) na interface, barra lateral (`복기`), prompts, catálogo de 16 métodos, exportação HTML interativa offline e todas as 62 entradas de Vozes.
- Adiciona histórico de alterações em 9 idiomas (`CHANGELOG.md` + `changelog/<lang>.md`), alternando automaticamente conforme o idioma ativo com fallback para inglês.
- Suaviza a órbita do Sol e da Lua em um arco contínuo com fade no horizonte, eliminando saltos ao meio-dia/meia-noite e cortes bruscos às 6:00/18:00.
- Acelera a geração com referências curtas em memória (`[E01]` + verificação por âncora curta, retrocompatível), prefixo compartilhado nos três domínios públicos para Prefix Cache (mantendo Auto-observação estritamente isolada) e cache local incremental de sessões.

## 0.3.0 — 2026.12.09 Kairos Pro

- Simplifica a tela inicial com Cápsula do Tempo, Cápsula de Modelo e a transição «Entrar no espaço-tempo» com oito mostradores.
- Unifica compartilhamento e exportação de HTML interativo detalhado e corrige a abertura de pastas no Windows, macOS e Linux.
