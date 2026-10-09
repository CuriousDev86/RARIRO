# `@rariro/domain`

This package is the product spec as TypeScript. Admin web and the field app import it. If you need a new business rule, add it here and cover it in `tests/` before wiring UI.

```bash
npm test
```

| File | Meaning |
| --- | --- |
| `src/roles.ts` | `admin` / `field` accounts vs `driver` / `passenger` seats |
| `src/trip.ts` | Reference + leg, cars, accept / pending / live / same-car crew / forfeit / retract |
| `src/profile.ts` | Who may read contact, personal car, bank |
| `src/invoice.ts` | Transit report shape, default event labels, snapshot for resubmit |
| `src/rules.ts` | Completeness and permission checks used at submit/review/export |

Do not duplicate these checks in React. Call the functions.
