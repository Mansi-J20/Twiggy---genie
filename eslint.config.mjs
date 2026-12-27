import next from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

const config = [
  ...next,
  ...typescript,
  // Full page loads after login changes are deliberate: they drop pages cached for the previous user.
  { rules: { "@next/next/no-location-assign-relative-destination": "off" } },
  { ignores: [".next/**", "next-env.d.ts"] },
];

export default config;
