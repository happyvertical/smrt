# Playground themes

The playground uses the canonical theme styles from `@happyvertical/smrt-ui`.
The unused copies formerly served from `themes/styles/` were removed so preset
colours and token vocabulary cannot drift from the library.

Use the package exports when a preview needs theme CSS directly:

```ts
import '@happyvertical/smrt-ui/themes/styles/all.css';
import '@happyvertical/smrt-ui/themes/styles/base.css';
```

`AppShell` already loads these styles for shell previews.
