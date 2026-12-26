// 首页/过渡页共用的烃基图标标记。启动页（刷新进入游戏时）在标题视图尚未挂载的情况下也用它渲染同一颗图标。
export const TITLE_MASCOT_HTML = `          <div class="title-hud-mascot" id="titleMascot" aria-label="烃基核心">
            <button type="button" class="title-mascot-button" id="titleMascotButton" aria-label="烃基核心：悬停或点击，加速电子自旋">
              <svg class="title-mascot-icon" viewBox="0 0 512 512" aria-hidden="true" focusable="false">
        <defs>
          <radialGradient id="titleCarbonFill" cx="34%" cy="29%" r="82%">
            <stop offset="0" stop-color="#2b2b2b"/>
            <stop offset=".55" stop-color="#202020"/>
            <stop offset="1" stop-color="#151515"/>
          </radialGradient>
          <radialGradient id="titleHFillA" cx="34%" cy="29%" r="82%">
            <stop offset="0" stop-color="#2d2d2d"/>
            <stop offset=".58" stop-color="#212121"/>
            <stop offset="1" stop-color="#161616"/>
          </radialGradient>
          <radialGradient id="titleHFillB" cx="34%" cy="29%" r="82%">
            <stop offset="0" stop-color="#292929"/>
            <stop offset=".58" stop-color="#1f1f1f"/>
            <stop offset="1" stop-color="#141414"/>
          </radialGradient>
          <radialGradient id="titleHFillC" cx="34%" cy="29%" r="82%">
            <stop offset="0" stop-color="#242424"/>
            <stop offset=".58" stop-color="#1d1d1d"/>
            <stop offset="1" stop-color="#131313"/>
          </radialGradient>
          <radialGradient id="titleHFillD" cx="34%" cy="29%" r="82%">
            <stop offset="0" stop-color="#2a2a2a"/>
            <stop offset=".58" stop-color="#202020"/>
            <stop offset="1" stop-color="#151515"/>
          </radialGradient>
          <filter id="titleSoftShadow" x="-35%" y="-35%" width="170%" height="170%" color-interpolation-filters="sRGB">
            <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#1d1c1b" flood-opacity=".22"/>
          </filter>
          <filter id="titleElectronGlow" x="-250%" y="-250%" width="600%" height="600%" color-interpolation-filters="sRGB">
            <feGaussianBlur stdDeviation="5" result="blur"/>
            <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
        </defs>
        <g>
          <g class="title-electron-field">
            <circle class="title-ering" cx="256" cy="256" r="214"/>
            <circle class="title-ering title-ering-b" cx="256" cy="256" r="242"/>
            <circle class="title-ering title-ering-c" cx="256" cy="256" r="180"/>
            <g class="title-eo title-eo-a"><circle class="title-electron" cx="470" cy="256" r="8" filter="url(#titleElectronGlow)"/></g>
            <g class="title-eo title-eo-b"><circle class="title-electron" cx="256" cy="498" r="6.5" filter="url(#titleElectronGlow)"/></g>
            <g class="title-eo title-eo-c"><circle class="title-electron" cx="436" cy="256" r="5.5" filter="url(#titleElectronGlow)"/></g>
          </g>
          <g filter="url(#titleSoftShadow)">
            <g class="title-orbit">
              <g class="title-bonds" stroke="#2b2b2b" stroke-width="18" stroke-linecap="round">
                <line class="title-bond" x1="256" y1="256" x2="107.5" y2="107.5"/>
                <line class="title-bond" x1="256" y1="256" x2="405.9" y2="106.1"/>
                <line class="title-bond" x1="256" y1="256" x2="110.3" y2="401.7"/>
                <line class="title-bond" x1="256" y1="256" x2="408.7" y2="408.7"/>
              </g>
              <circle class="title-atom title-atom-a" cx="107.5" cy="107.5" r="52" fill="url(#titleHFillA)"/>
              <circle class="title-atom title-atom-b" cx="405.9" cy="106.1" r="52" fill="url(#titleHFillB)"/>
              <circle class="title-atom title-atom-c" cx="110.3" cy="401.7" r="52" fill="url(#titleHFillC)"/>
              <circle class="title-atom title-atom-d" cx="408.7" cy="408.7" r="52" fill="url(#titleHFillD)"/>
            </g>
            <g class="title-core">
              <circle class="title-carbon" cx="256" cy="256" r="132" fill="url(#titleCarbonFill)"/>
              <!-- 保留原纸白面罩；眼睛改成 I I 形的圆角竖条（不是椭圆），不再加嘴。 -->
              <rect x="168" y="198" width="176" height="116" rx="43" fill="#e8e5de"/>
              <g fill="#202020">
                <rect class="eye title-eye" x="208" y="227" width="16" height="58" rx="7"/>
                <rect class="eye title-eye" x="288" y="227" width="16" height="58" rx="7"/>
              </g>
              <g class="title-x-eyes" fill="none" stroke="#202020" stroke-width="8" stroke-linecap="round">
                <line x1="205" y1="241" x2="229" y2="271"/>
                <line x1="229" y1="241" x2="205" y2="271"/>
                <line x1="285" y1="241" x2="309" y2="271"/>
                <line x1="309" y1="241" x2="285" y2="271"/>
              </g>
            </g>
          </g>
        </g>
      </svg>
            </button>
            <div class="title-mascot-foot">
              <span class="title-mascot-kicker">HYDROCARBON CORE</span>
              <span class="title-mascot-status" id="titleMascotStatus">电子自旋中</span>
            </div>
            <p class="title-mascot-hint">悬停或点击 · 加速电子自旋</p>
          </div>
`;
