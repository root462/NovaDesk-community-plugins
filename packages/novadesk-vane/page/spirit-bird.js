'use strict'

// Keep paint servers local to each bird. Cards, the detail view and the hub coexist.
const spiritBird = (() => {
  let instance = 0
  return function renderSpirit() {
    const id = `spirit-${++instance}-`
    // Finish the breast above the tail fan. Only the coverts overlap the feather roots.
    const body = 'M76 116C85 99 92 86 110 83C134 79 128 56 149 54C163 52 166 64 176 62L195 57C177 68 166 67 161 88C156 111 136 127 111 126C96 126 92 119 76 116Z'
    const wing = 'M116 101C137 86 67 59 31 15C35 35 43 46 58 58Q39 50 23 36Q35 63 65 74Q39 69 26 60Q42 83 75 86Q51 88 42 85C63 102 100 114 116 101Z'
    const glint = (path,phase) => `<g fill="none" stroke="none" style="--phase:${phase}">
      <path d="${path}" class="spirit-ray" pathLength="100"/>
      <circle class="spirit-spark" r="9" fill="url(#${id}shine)" style="offset-path:path('${path}')"/>
    </g>`
    return `<svg class="spirit-bird" viewBox="0 0 200 200" aria-hidden="true" focusable="false" fill="none" stroke-linejoin="round" stroke-linecap="round">
    <defs>
      <linearGradient id="${id}jade" gradientUnits="userSpaceOnUse" x1="99" y1="59" x2="135" y2="125">
        <stop stop-color="var(--crest)" stop-opacity=".91"/><stop offset=".2" stop-color="#36eae6" stop-opacity=".76"/>
        <stop offset=".5" stop-color="var(--jade)" stop-opacity=".55"/><stop offset=".72" stop-color="var(--deep-jade)" stop-opacity=".77"/>
        <stop offset="1" stop-color="var(--jade)" stop-opacity=".36"/>
      </linearGradient>
      <linearGradient id="${id}plume" x1="0" y1="0" x2=".8" y2="1">
        <stop stop-color="var(--crest)" stop-opacity=".76"/><stop offset=".25" stop-color="var(--tip)" stop-opacity=".54"/>
        <stop offset=".55" stop-color="var(--jade)" stop-opacity=".29"/><stop offset=".8" stop-color="var(--deep-jade)" stop-opacity=".61"/>
        <stop offset="1" stop-color="#46e5ec" stop-opacity=".72"/>
      </linearGradient>
      <linearGradient id="${id}tail" x1="0" y1="1" x2=".85" y2="0">
        <stop stop-color="var(--crest)" stop-opacity=".12"/><stop offset=".33" stop-color="var(--tip)" stop-opacity=".47"/>
        <stop offset=".7" stop-color="var(--jade)" stop-opacity=".37"/><stop offset="1" stop-color="var(--deep-jade)" stop-opacity=".72"/>
      </linearGradient>
      <filter id="${id}soft" x="-25%" y="-25%" width="150%" height="150%" color-interpolation-filters="sRGB">
        <feGaussianBlur stdDeviation="1.25"/>
      </filter>
      <filter id="${id}mist" x="-25%" y="-35%" width="150%" height="170%" color-interpolation-filters="sRGB">
        <feGaussianBlur stdDeviation="3.2"/>
      </filter>
      <linearGradient id="${id}fade" gradientUnits="userSpaceOnUse" x1="101" y1="102" x2="79" y2="120">
        <stop stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="white"/>
      </linearGradient>
      <mask id="${id}tail-root"><rect width="200" height="200" fill="url(#${id}fade)"/></mask>
      <linearGradient id="${id}rump" gradientUnits="userSpaceOnUse" x1="72" y1="0" x2="99" y2="0">
        <stop stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="white"/>
      </linearGradient>
      <mask id="${id}body-base"><rect width="200" height="200" fill="url(#${id}rump)"/></mask>
      <radialGradient id="${id}shoulder" gradientUnits="userSpaceOnUse" cx="112" cy="98" r="34">
        <stop stop-color="white" stop-opacity=".08"/><stop offset=".46" stop-color="white" stop-opacity=".72"/><stop offset="1" stop-color="white"/>
      </radialGradient>
      <mask id="${id}joint" maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="200"><rect width="200" height="200" fill="url(#${id}shoulder)"/></mask>
      <linearGradient id="${id}bill" gradientUnits="userSpaceOnUse" x1="147" y1="68" x2="187" y2="60">
        <stop stop-color="var(--tip)" stop-opacity="0"/><stop offset="1" stop-color="var(--tip)"/>
      </linearGradient>
      <radialGradient id="${id}shine"><stop stop-color="#faffff"/><stop offset=".36" stop-color="#96fffa" stop-opacity=".74"/><stop offset="1" stop-color="#2eeaff" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}chest-fade" gradientUnits="userSpaceOnUse" x1="0" y1="78" x2="0" y2="99">
        <stop stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="white"/>
      </linearGradient>
      <mask id="${id}chest-light"><rect width="200" height="200" fill="url(#${id}chest-fade)"/></mask>
      <clipPath id="${id}chest"><path d="${body}"/></clipPath>
      <clipPath id="${id}primaries"><path d="${wing}"/></clipPath>
    </defs>
    <g class="spirit-lift">
      <g class="spirit-far" mask="url(#${id}joint)">
        <path d="M103 105C84 50 105 46 109 8Q119 33 112 55Q120 49 122 32Q126 61 115 74Q121 69 126 55Q128 77 116 99Q110 109 103 105Z" fill="url(#${id}plume)" filter="url(#${id}soft)"/>
        <path d="M109 11Q108 37 100 56Q110 46 109 11M105 82Q109 52 122 35Q118 62 105 82" fill="var(--tip)" opacity=".52"/>
        ${glint('M105 85C94 54 112 42 109 12',.58)}
      </g>
      <g class="spirit-tail" mask="url(#${id}tail-root)" fill="url(#${id}tail)">
        <g filter="url(#${id}soft)">
          <path d="M97 108C71 108 59 131 17 123C43 144 74 129 96 115Z"/>
          <path d="M97 109C68 114 55 146 12 155C56 162 77 134 97 115Z"/>
          <path d="M97 109C66 120 75 155 48 175C80 164 84 135 99 117Z"/>
        </g>
        <path d="M90 112C63 119 48 134 18 123C48 139 67 122 90 112Z" fill="var(--tip)" opacity=".47"/>
        <path d="M89 116C66 123 54 149 12 155C50 156 72 129 89 116Z" fill="var(--tip)" opacity=".61"/>
        <path d="M91 119C73 134 73 157 48 175C76 159 79 133 91 119Z" fill="var(--tip)" opacity=".49"/>
        ${glint('M85 114C63 123 47 134 18 124',.19)}
        ${glint('M89 117C66 126 51 151 14 155',.67)}
        ${glint('M91 118C73 134 73 157 49 174',.91)}
      </g>
      <g class="spirit-crest">
      <path d="M161 61C148 52 135 49 130 36Q129 55 145 60Q135 59 126 53Q131 65 144 66Z" fill="url(#${id}plume)" filter="url(#${id}soft)"/>
      <path d="M130 36Q137 54 154 56Q140 57 130 36Z" fill="var(--tip)" opacity=".5"/>
      </g>
      <g mask="url(#${id}body-base)">
        <path d="${body}" fill="url(#${id}jade)"/>
        <g clip-path="url(#${id}chest)">
          <path d="M145 63C162 71 178 59 196 56Q175 71 151 73Z" fill="url(#${id}bill)"/>
          <path d="M86 114C141 121 119 84 180 64C153 81 169 130 109 131Z" fill="var(--tip)" filter="url(#${id}mist)" opacity=".48"/>
          <path d="M86 107C139 126 128 79 174 68C140 87 152 116 114 119Q99 118 86 107Z" fill="#13e5db" opacity=".47" filter="url(#${id}soft)"/>
          <path d="M175 66C144 81 161 119 109 120C150 107 134 80 175 66Z" fill="#acfff9" opacity=".62" filter="url(#${id}soft)"/>
          <path d="M71 116C94 93 118 106 133 75Q144 99 113 105Q93 109 85 122Z" fill="var(--deep-jade)" opacity=".49" filter="url(#${id}mist)"/>
          <path d="M151 62C128 69 139 86 110 94Q88 99 76 115C97 82 110 92 129 71Q141 56 151 62Z" fill="var(--tip)" filter="url(#${id}mist)" opacity=".48"/>
          <g mask="url(#${id}chest-light)">
            <ellipse class="spirit-shine" cx="169" cy="71" rx="21" ry="47" fill="url(#${id}shine)" transform="rotate(32 169 71)"/>
            ${glint('M149 90C144 111 122 123 101 117',.35)}
          </g>
        </g>
      </g>
      <path d="M113 101C92 101 90 122 66 126Q80 119 82 110L73 111Q87 104 94 96Z" fill="var(--jade)" filter="url(#${id}soft)" opacity=".58"/>
      <path d="M103 100Q93 115 69 120Q84 113 88 107Z" fill="var(--tip)" opacity=".38"/>
      <path d="M101 51C96 81 113 73 121 93Q121 107 96 114C116 89 88 83 101 51Z" filter="url(#${id}mist)" fill="var(--jade)" opacity=".66"/>
      <g class="spirit-near" mask="url(#${id}joint)">
        <path d="${wing}" fill="url(#${id}plume)" filter="url(#${id}soft)"/>
        <g clip-path="url(#${id}primaries)">
          <path d="M31 15C65 54 94 51 114 92C86 68 62 74 31 15Z" fill="var(--tip)" opacity=".49"/>
          <path d="M23 37Q52 68 108 92Q58 83 23 37ZM24 60Q58 85 109 95Q60 93 24 60" fill="var(--tip)" opacity=".47"/>
          <path d="M39 36Q51 61 101 79Q79 62 39 36ZM40 63Q58 80 91 85Q64 74 40 63" fill="var(--crest)" opacity=".27"/>
          <ellipse class="spirit-flare" cx="112" cy="88" rx="17" ry="52" fill="url(#${id}shine)"/>
        </g>
        ${glint('M115 93C91 48 65 58 32 17',.07)}
        ${glint('M107 89Q55 72 28 42',.43)}
        ${glint('M102 91Q62 86 32 66',.79)}
        <path d="M121 97C105 80 77 83 61 71C96 94 98 89 106 96Q93 101 70 92Q96 113 121 97Z" fill="var(--tip)" opacity=".46" filter="url(#${id}mist)"/>
      </g>
      <path d="M73 77C97 89 121 73 119 94C117 109 86 115 76 116C84 107 103 102 102 96C101 90 86 89 73 77Z" fill="var(--jade)" filter="url(#${id}mist)" opacity=".68"/>
      <path d="M79 86C93 89 119 83 112 96Q104 106 78 114C124 91 94 95 79 86Z" fill="var(--tip)" filter="url(#${id}mist)" opacity=".48"/>
    </g>
    <g fill="#d9fff8" class="spirit-motes">
      <path d="M75 25Q76 32 81 33Q76 34 75 41Q74 34 69 33Q74 32 75 25"/>
      <path d="M146 121Q147 129 153 130Q147 131 146 139Q145 131 139 130Q145 129 146 121"/>
      <circle cx="36" cy="120" r="2.5"/><circle cx="45" cy="112" r="1.45"/><circle cx="125" cy="145" r="1.7"/>
    </g>
  </svg>`
  }
})()
