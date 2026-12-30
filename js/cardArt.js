/**
 * Copyright-safe bespoke SVG illustrations and HTML renderers for Ogura Hyakunin Isshu cards.
 */

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getCardRoleMeta(card) {
  if (card.isSemimaru) {
    return { roleClass: 'role-semimaru', badge: '蝉丸', sub: '特殊札' };
  }
  if (card.type === 'bozu') {
    return { roleClass: 'role-bozu', badge: '坊主', sub: '没収' };
  }
  if (card.type === 'hime') {
    return {
      roleClass: 'role-hime',
      badge: card.isEmperor ? '姫・帝' : '姫',
      sub: '総取り',
    };
  }
  if (card.isEmperor) {
    return { roleClass: 'role-emperor', badge: '帝', sub: '殿札' };
  }
  return { roleClass: 'role-tono', badge: '殿', sub: '獲得' };
}

function buildPortraitSvg(card) {
  // Princess (姫) — layered jūnihitoe robe, flowing black hair, crimson-gold fan
  if (card.type === 'hime') {
    return `
      <svg class="karuta-portrait" viewBox="0 0 120 130" aria-hidden="true">
        <defs>
          <radialGradient id="himeBg" cx="50%" cy="38%" r="58%">
            <stop offset="0%" stop-color="#FFEAD8"/>
            <stop offset="100%" stop-color="#F6D5C9" stop-opacity="0.1"/>
          </radialGradient>
        </defs>
        <circle cx="58" cy="48" r="42" fill="url(#himeBg)"/>
        <!-- Sakura petals -->
        <circle cx="24" cy="28" r="4" fill="#E399A2" opacity="0.65"/>
        <circle cx="96" cy="22" r="3" fill="#E399A2" opacity="0.55"/>
        <circle cx="18" cy="60" r="2.8" fill="#D4A64A" opacity="0.55"/>
        <!-- Flowing dark hair -->
        <path d="M58 20 C36 20, 26 42, 26 78 C24 102, 20 118, 22 128 L94 128 C96 116, 90 98, 89 72 C88 42, 78 20, 58 20 Z" fill="#1F1A22"/>
        <!-- Outer robe (十二単 layers) -->
        <path d="M10 128 C14 96, 30 74, 58 72 C86 74, 104 96, 110 128 Z" fill="#B8322E"/>
        <path d="M18 128 C23 99, 36 78, 58 76 C80 78, 95 99, 102 128 Z" fill="#E78D96"/>
        <path d="M28 128 C33 102, 43 82, 58 80 C73 82, 85 102, 92 128 Z" fill="#FBF2DE"/>
        <path d="M38 128 C42 106, 48 87, 58 84 C68 87, 76 106, 82 128 Z" fill="#9E2438"/>
        <!-- Collar gold trim -->
        <path d="M46 66 L58 92 L70 66" fill="none" stroke="#D4A64A" stroke-width="3.2" stroke-linejoin="round"/>
        <!-- Face -->
        <ellipse cx="58" cy="48" rx="16" ry="20" fill="#FBEADB" stroke="#6E4E42" stroke-width="1"/>
        <!-- Delicate bangs & eyes -->
        <path d="M41 43 C44 31, 72 31, 75 43 C70 36, 47 36, 41 43 Z" fill="#1F1A22"/>
        <path d="M48 48 Q52 46 55 48" stroke="#2B2128" stroke-width="1.5" fill="none" stroke-linecap="round"/>
        <path d="M61 48 Q65 46 68 48" stroke="#2B2128" stroke-width="1.5" fill="none" stroke-linecap="round"/>
        <circle cx="58" cy="59" r="1.8" fill="#C84648"/>
        <!-- Hiōgi folding fan -->
        <g transform="translate(64 76) rotate(-14)">
          <path d="M0 24 L-18 -8 A30 30 0 0 1 22 -8 Z" fill="#F9E8B8" stroke="#B88732" stroke-width="1.5"/>
          <path d="M0 24 L-8 -11 M0 24 L4 -12 M0 24 L14 -10" stroke="#C43731" stroke-width="1.1" opacity="0.72"/>
          <circle cx="0" cy="24" r="2.2" fill="#B8322E"/>
        </g>
        <!-- Imperial crown ornament if Jito Tenno -->
        ${
          card.isEmperor
            ? `<path d="M42 26 L58 12 L74 26" fill="none" stroke="#D4A64A" stroke-width="3" stroke-linecap="round"/>
               <circle cx="58" cy="12" r="3.5" fill="#D4A64A"/>`
            : `<path d="M46 28 Q58 21 70 28" fill="none" stroke="#D4A64A" stroke-width="2.2" stroke-linecap="round"/>`
        }
      </svg>
    `;
  }

  // Semimaru (蝉丸) — hooded hermit holding a biwa lute under moonlit halo
  if (card.isSemimaru) {
    return `
      <svg class="karuta-portrait" viewBox="0 0 120 130" aria-hidden="true">
        <defs>
          <radialGradient id="semiMoon" cx="50%" cy="40%" r="55%">
            <stop offset="0%" stop-color="#F6E3A6" stop-opacity="0.7"/>
            <stop offset="100%" stop-color="#6B4F8A" stop-opacity="0.06"/>
          </radialGradient>
        </defs>
        <circle cx="56" cy="46" r="38" fill="url(#semiMoon)" stroke="#C99A44" stroke-width="1.5" stroke-dasharray="4 4"/>
        <!-- Hooded cloak -->
        <path d="M14 128 C18 90, 30 62, 58 60 C86 62, 98 90, 104 128 Z" fill="#3D2C45"/>
        <path d="M36 62 C34 32, 46 18, 58 18 C72 18, 84 32, 82 64 C76 54, 42 54, 36 62 Z" fill="#4E3858"/>
        <!-- Face shadow -->
        <ellipse cx="58" cy="48" rx="15" ry="17" fill="#EDD4C0"/>
        <path d="M42 38 Q58 22 74 38 Q62 32 42 38 Z" fill="#2A1E30"/>
        <path d="M48 48 L55 48 M61 48 L68 48" stroke="#2B2128" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M51 58 Q58 55 65 58" stroke="#6E4E42" stroke-width="1.4" fill="none"/>
        <!-- Biwa lute -->
        <g transform="translate(58 92) rotate(-28)">
          <ellipse cx="0" cy="14" rx="17" ry="22" fill="#8B5A2B" stroke="#D9B15E" stroke-width="1.6"/>
          <rect x="-4" y="-30" width="8" height="28" rx="2" fill="#5D3A1A"/>
          <line x1="-2" y1="-26" x2="-2" y2="30" stroke="#F7E5B8" stroke-width="0.9"/>
          <line x1="2" y1="-26" x2="2" y2="30" stroke="#F7E5B8" stroke-width="0.9"/>
          <path d="M-9 10 L9 10" stroke="#D9B15E" stroke-width="2"/>
        </g>
        <!-- Folded golden collar -->
        <path d="M43 64 L58 84 L73 64" fill="none" stroke="#D9B15E" stroke-width="2.2"/>
      </svg>
    `;
  }

  // Monk (坊主) — shaved head, ink ensō circle, kesa robe, juzu beads
  if (card.type === 'bozu') {
    return `
      <svg class="karuta-portrait" viewBox="0 0 120 130" aria-hidden="true">
        <!-- Ink ensō circle -->
        <circle cx="58" cy="48" r="38" fill="none" stroke="#5A4D41" stroke-width="5" stroke-dasharray="198 42" stroke-linecap="round" opacity="0.28"/>
        <!-- Robe -->
        <path d="M12 128 C16 92, 30 68, 58 66 C86 68, 100 92, 106 128 Z" fill="#2E3236"/>
        <!-- Diagonal kesa sash (袈裟) -->
        <path d="M26 82 L88 128 L66 128 L20 96 Z" fill="#A67432"/>
        <path d="M28 84 L84 128" stroke="#E0B866" stroke-width="1.4" opacity="0.7"/>
        <!-- Collar -->
        <path d="M43 66 L58 88 L73 66" fill="none" stroke="#EFE6D5" stroke-width="4" stroke-linejoin="round"/>
        <!-- Shaved head -->
        <ellipse cx="58" cy="45" rx="18" ry="21" fill="#EAD0B8" stroke="#7A5D49" stroke-width="1.2"/>
        <ellipse cx="52" cy="34" rx="6" ry="3.5" fill="#FFF7EE" opacity="0.55"/>
        <!-- Serene closed eyes & expression -->
        <path d="M47 45 Q51 48 55 45" stroke="#2D2622" stroke-width="1.7" fill="none" stroke-linecap="round"/>
        <path d="M61 45 Q65 48 69 45" stroke="#2D2622" stroke-width="1.7" fill="none" stroke-linecap="round"/>
        <path d="M54 55 Q58 58 62 55" stroke="#7A5D49" stroke-width="1.4" fill="none" stroke-linecap="round"/>
        <!-- Juzu prayer beads -->
        <g fill="#5C3A21" stroke="#D4A64A" stroke-width="0.6">
          <circle cx="52" cy="94" r="3.4"/>
          <circle cx="58" cy="98" r="3.4"/>
          <circle cx="64" cy="94" r="3.4"/>
          <circle cx="67" cy="88" r="3.4"/>
          <circle cx="49" cy="88" r="3.4"/>
        </g>
      </svg>
    `;
  }

  // Emperor (帝) — male imperial noble under crimson-gold misu bamboo blind
  if (card.isEmperor) {
    return `
      <svg class="karuta-portrait" viewBox="0 0 120 130" aria-hidden="true">
        <!-- Raised tatami dais (段付き) -->
        <rect x="6" y="108" width="108" height="22" fill="#8C2626"/>
        <rect x="6" y="108" width="108" height="6" fill="#D4A64A"/>
        <!-- Imperial blind (御簾) -->
        <rect x="4" y="4" width="112" height="18" fill="#B8322E" opacity="0.88"/>
        <line x1="4" y1="10" x2="116" y2="10" stroke="#D4A64A" stroke-width="1.4"/>
        <line x1="4" y1="16" x2="116" y2="16" stroke="#D4A64A" stroke-width="1.4"/>
        <!-- Imperial halo -->
        <circle cx="58" cy="54" r="32" fill="#F6DF9C" opacity="0.32"/>
        <!-- Sokutai robe (golden-amber) -->
        <path d="M16 114 C22 86, 36 68, 58 66 C80 68, 94 86, 102 114 Z" fill="#C48F2E"/>
        <path d="M26 114 C31 92, 42 74, 58 72 C74 74, 86 92, 92 114 Z" fill="#9E2424"/>
        <path d="M44 66 L58 92 L72 66" fill="none" stroke="#F8E7BA" stroke-width="3.2"/>
        <!-- Kanmuri hat -->
        <rect x="45" y="18" width="26" height="15" rx="3" fill="#1C1921"/>
        <rect x="52" y="11" width="12" height="10" rx="2" fill="#1C1921"/>
        <path d="M64 15 Q82 14 88 29" stroke="#1C1921" stroke-width="3.2" fill="none" stroke-linecap="round"/>
        <!-- Face -->
        <ellipse cx="58" cy="49" rx="15" ry="18" fill="#F3DBC4" stroke="#6E4E42" stroke-width="1"/>
        <path d="M48 48 L54 48 M62 48 L68 48" stroke="#221D24" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M51 58 Q58 60 65 58" stroke="#4D352B" stroke-width="1.5" fill="none"/>
        <!-- Shaku wooden scepter -->
        <rect x="66" y="74" width="6" height="32" rx="2" transform="rotate(14 69 90)" fill="#E9CFA0" stroke="#7A5629" stroke-width="1"/>
      </svg>
    `;
  }

  // Male courtier (殿) — indigo/slate sokutai robe & kanmuri cap
  return `
    <svg class="karuta-portrait" viewBox="0 0 120 130" aria-hidden="true">
      <circle cx="58" cy="52" r="36" fill="#DCE6EE" opacity="0.55"/>
      <!-- Sokutai robe -->
      <path d="M12 128 C16 90, 32 68, 58 66 C84 68, 100 90, 106 128 Z" fill="#2A425E"/>
      <path d="M26 128 C30 96, 42 76, 58 74 C74 76, 86 96, 92 128 Z" fill="#3B5B7E"/>
      <path d="M43 66 L58 92 L73 66" fill="none" stroke="#F0E6D2" stroke-width="3.2" stroke-linejoin="round"/>
      <path d="M47 68 L58 88 L69 68" fill="none" stroke="#C99B48" stroke-width="1.5"/>
      <!-- Kanmuri cap -->
      <rect x="44" y="21" width="28" height="14" rx="3" fill="#1F1C24"/>
      <rect x="52" y="13" width="12" height="10" rx="2" fill="#1F1C24"/>
      <path d="M64 18 Q84 18 90 36" stroke="#1F1C24" stroke-width="3" fill="none" stroke-linecap="round"/>
      <!-- Face -->
      <ellipse cx="58" cy="50" rx="15" ry="18" fill="#F2DAC2" stroke="#6E4E42" stroke-width="1"/>
      <path d="M48 48 L54 48 M62 48 L68 48" stroke="#221D24" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M52 59 Q58 61 64 59" stroke="#4F372C" stroke-width="1.5" fill="none"/>
      <!-- Shaku scepter -->
      <rect x="65" y="79" width="6" height="34" rx="2" transform="rotate(14 68 96)" fill="#E6CAA0" stroke="#7A5629" stroke-width="1"/>
    </svg>
  `;
}

/**
 * Renders the front face of a traditional Ogura Hyakunin Isshu yomifuda (reading card).
 */
export function renderKarutaCardHtml(card) {
  const meta = getCardRoleMeta(card);
  const poetDisplay = escapeHtml(card.poet);
  const kamiDisplay = escapeHtml(card.kami).replace(/\s+/g, '<br/>');
  const shimoDisplay = escapeHtml(card.shimo).replace(/\s+/g, '<br/>');

  return `
    <div class="karuta-face karuta-front ${meta.roleClass}">
      <div class="karuta-inner">
        <div class="karuta-top-bar">
          <span class="karuta-num">第${card.number}首</span>
          <span class="karuta-role-badge">${meta.badge}</span>
        </div>
        <div class="karuta-poem-area">
          <div class="karuta-verse karuta-kami">${kamiDisplay}</div>
          <div class="karuta-verse karuta-shimo">${shimoDisplay}</div>
          <div class="karuta-poet">${poetDisplay}</div>
        </div>
        <div class="karuta-art-area">
          ${buildPortraitSvg(card)}
        </div>
      </div>
    </div>
  `;
}

/**
 * Renders the back face of a karuta card (traditional crimson-gold geometric crest).
 */
export function renderCardBackHtml() {
  return `
    <div class="karuta-face karuta-back" aria-hidden="true">
      <div class="karuta-back-inner">
        <div class="karuta-back-emblem">
          <span class="karuta-back-kanji">百</span>
          <span class="karuta-back-sub">放置めくり</span>
        </div>
      </div>
    </div>
  `;
}
