
      import { installProcessHooks } from "./hooks";
      installProcessHooks({ dev: true, dataDir: "/x" });
      setTimeout(() => { throw new Error("kaboom"); }, 10);
    