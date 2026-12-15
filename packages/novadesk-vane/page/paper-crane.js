'use strict'

// Each instance owns its gradients so the gallery and the live hub can coexist.
const paperCrane = (() => {
  let serial = 0
  return () => {
    const id = `crane-${++serial}-`
    return `<svg class="paper-bird" viewBox="0 0 200 200" focusable="false" aria-hidden="true">
      <defs>
        <linearGradient id="${id}white" x1=".2" y1="0" x2=".8" y2="1">
          <stop stop-color="#fff"/><stop offset=".55" stop-color="#fcfcfb"/><stop offset="1" stop-color="#d4dbe3"/>
        </linearGradient>
        <linearGradient id="${id}underside" x1="0" y1=".1" x2=".7" y2="1">
          <stop stop-color="#fcfdff"/><stop offset=".62" stop-color="#d2d9e3"/><stop offset="1" stop-color="#8e9aab"/>
        </linearGradient>
        <linearGradient id="${id}fold" x1=".2" y1=".85" x2=".85" y2=".2">
          <stop stop-color="#9ba6b5"/><stop offset=".58" stop-color="#dfe4ea"/><stop offset="1" stop-color="#fafbfc"/>
        </linearGradient>
        <linearGradient id="${id}shade" x1=".5" y1="0" x2=".5" y2="1">
          <stop stop-color="#455167" stop-opacity=".52"/><stop offset="1" stop-color="#68798e" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g class="crane-lift">
        <g class="crane-tail">
          <path d="M5 63L91 101L103 131Z" fill="url(#${id}white)"/>
          <path d="M5 63L94 112L103 131Z" fill="url(#${id}fold)"/>
          <path d="M5 63L75 105L94 112Z" fill="#fff"/>
        </g>
        <g class="crane-far">
          <path d="M72 111L118 8L133 111Z" fill="url(#${id}white)"/>
          <path d="M72 111L118 8L103 111Z" fill="url(#${id}underside)"/>
          <path d="M103 111L118 8L121 111Z" fill="#fff"/>
          <path class="crane-shade" d="M72 111L118 8L133 111Z" fill="#728098"/>
        </g>
        <path d="M70 113L101 86L133 113L110 145L87 132Z" fill="url(#${id}white)"/>
        <path d="M70 113L101 86L110 145Z" fill="url(#${id}underside)"/>
        <path d="M101 86L133 113L110 145Z" fill="url(#${id}fold)"/>
        <path d="M101 86L124 106L110 113Z" fill="#fff"/>
        <g class="crane-neck">
          <path d="M111 108L157 52L173 55L134 119L110 145Z" fill="url(#${id}white)"/>
          <path d="M110 145L134 119L173 55L158 69Z" fill="url(#${id}fold)"/>
          <path d="M110 145L111 108L157 52Z" fill="#fff"/>
          <g class="crane-beak">
          <path d="M157 52L173 55L196 87L158 69Z" fill="#fff"/>
          <path d="M157 52L196 87L158 69Z" fill="url(#${id}underside)"/>
          </g>
          <path d="M151 63L157 52L158 69L145 88Z" fill="#65728a" opacity=".22"/>
        </g>
        <path d="M70 113L134 113L110 145L87 132Z" fill="url(#${id}white)"/>
        <path d="M70 113L134 113L110 145L87 132Z" fill="url(#${id}shade)" class="crane-shadow"/>
        <path d="M110 145L126 119L134 113Z" fill="#a9b3c1"/>
        <g class="crane-near">
          <path d="M70 113L134 113L20 161Z" fill="url(#${id}white)"/>
          <path d="M70 113L94 113L20 161Z" fill="#fff"/>
          <path d="M94 113L134 113L20 161Z" fill="url(#${id}fold)"/>
          <path d="M94 113L121 113L20 161Z" fill="#fff" opacity=".89"/>
          <path class="crane-shade" d="M70 113L134 113L20 161Z" fill="#75829a"/>
        </g>
      </g>
    </svg>`
  }
})()
