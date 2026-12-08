# Design QA

- Reference: the user-provided workorder-card screenshot and the existing `pages/workorder` card implementation.
- Implementation: `pages/home/sjc_data/index`.
- Viewport: WeChat DevTools, iPhone 12/13 (Pro), 93% simulator scale.
- States checked: 已蓄水, 已弃降, and 查看详情.
- Result: Passed.

## Findings

- The card now matches the workorder card hierarchy: place title, service area, distance, two coordinate panels, three quality tags, creation time, and detail action.
- Live backend records are enriched with the linked WiFi point so the card renders `永兴镇`, `船山区 · 永兴乡镇服务中心`, coordinates, operator, and quality labels instead of placeholder order information.
- The two segmented filters switch correctly and the detail action opens and closes normally.
- The page compiles in WeChat DevTools without WXSS path errors.
