# Graph Report - Omniroute  (2026-11-30)

## Corpus Check
- Corpus is ~42,674 words - fits in a single context window. You may not need a graph.

## Summary
- 455 nodes · 1046 edges · 10 communities
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 34 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Next.js Frontend Pages
- Claude Web Studio Client
- HDR FastAPI Backend
- HDR Image Pipeline
- HDR Backend Tests
- Frontend Layout and Config
- Node Built-in References
- Cosmic Wallpaper Animation
- TypeScript Config
- Today Script

## God Nodes (most connected - your core abstractions)
1. `Studio()` - 27 edges
2. `bindEvents()` - 24 edges
3. `polish()` - 18 edges
4. `showToast()` - 18 edges
5. `get_session()` - 17 edges
6. `compilerOptions` - 16 edges
7. `submitPrompt()` - 16 edges
8. `upload()` - 14 edges
9. `make_bracket()` - 13 edges
10. `main()` - 12 edges

## Surprising Connections (you probably didn't know these)
- `Studio()` --calls--> `AmbientBackground()`  [EXTRACTED]
  hdr-studio/frontend/app/page.tsx → hdr-studio/frontend/components/AmbientBackground.tsx
- `Studio()` --calls--> `acceptedFiles()`  [EXTRACTED]
  hdr-studio/frontend/app/page.tsx → hdr-studio/frontend/components/Dropzone.tsx
- `Studio()` --calls--> `Dropzone()`  [EXTRACTED]
  hdr-studio/frontend/app/page.tsx → hdr-studio/frontend/components/Dropzone.tsx
- `Studio()` --calls--> `ExportModal()`  [EXTRACTED]
  hdr-studio/frontend/app/page.tsx → hdr-studio/frontend/components/ExportModal.tsx
- `Studio()` --calls--> `Filmstrip()`  [EXTRACTED]
  hdr-studio/frontend/app/page.tsx → hdr-studio/frontend/components/Filmstrip.tsx

## Import Cycles
- None detected.

## Communities (10 total, 0 thin omitted)

### Community 0 - "Next.js Frontend Pages"
Cohesion: 0.05
Nodes (72): clamp(), Segment(), Studio(), Toast, Tool(), AmbientBackground(), ACCEPT, acceptedFiles() (+64 more)

### Community 1 - "Claude Web Studio Client"
Cohesion: 0.08
Nodes (70): addCopyButtonsToCodeBlocks(), appendSystemNotice(), appendUserMessage(), bindEvents(), checkOmniroute(), checkStatus(), cleanTextForSpeech(), clearAttachments() (+62 more)

### Community 2 - "HDR FastAPI Backend"
Cohesion: 0.08
Nodes (35): adjust(), adjust_all(), _check_id(), clean_fusion(), clean_params(), delete_session(), destroy_session(), download_one() (+27 more)

### Community 3 - "HDR Image Pipeline"
Cohesion: 0.09
Nodes (30): align(), _auto_white_balance(), downscale(), _geometry(), group_brackets(), _levels(), load_image(), _luma_gain() (+22 more)

### Community 4 - "HDR Backend Tests"
Cohesion: 0.08
Nodes (25): bracket_files(), check(), main(), upload(), api_checks(), check(), main(), unit_checks() (+17 more)

### Community 5 - "Frontend Layout and Config"
Cohesion: 0.07
Nodes (29): metadata, nextConfig, dependencies, lucide-react@^1.84.0, next@16.4.6, react@19.3.0, react-dom@19.3.0, devDependencies (+21 more)

### Community 6 - "Node Built-in References"
Cohesion: 0.09
Nodes (25): activeProcesses, cached(), cpuPercent(), fs, getWorkspaceFileTree(), http, loadSessionMessages(), loadSessions() (+17 more)

### Community 7 - "Cosmic Wallpaper Animation"
Cohesion: 0.18
Nodes (21): bindEvents(), cycleMode(), debounce(), drawDistantTerrestrial(), drawGasGiantBody(), drawMoonSelene(), drawNebulae(), drawPlanetarySystem() (+13 more)

### Community 8 - "TypeScript Config"
Cohesion: 0.11
Nodes (18): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+10 more)

### Community 9 - "Today Script"
Cohesion: 0.50
Nodes (3): dateString, options, today

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `react` connect `Next.js Frontend Pages` to `Frontend Layout and Config`?**
  _High betweenness centrality (0.016) - this node is a cross-community bridge._
- **Are the 9 inferred relationships involving `bindEvents()` (e.g. with `closeMobileSidebar()` and `exportChatMarkdown()`) actually correct?**
  _`bindEvents()` has 9 INFERRED edges - model-reasoned connections that need verification._
- **Should `Next.js Frontend Pages` be split into smaller, more focused modules?**
  _Cohesion score 0.051935081148564294 - nodes in this community are weakly interconnected._
- **Why does `lucide-react` connect `Next.js Frontend Pages` to `Frontend Layout and Config`?**
  _High betweenness centrality (0.015) - this node is a cross-community bridge._
- **Should `Claude Web Studio Client` be split into smaller, more focused modules?**
  _Cohesion score 0.07578947368421053 - nodes in this community are weakly interconnected._
- **Should `HDR FastAPI Backend` be split into smaller, more focused modules?**
  _Cohesion score 0.07596153846153846 - nodes in this community are weakly interconnected._
- **Should `HDR Image Pipeline` be split into smaller, more focused modules?**
  _Cohesion score 0.08649912331969609 - nodes in this community are weakly interconnected._