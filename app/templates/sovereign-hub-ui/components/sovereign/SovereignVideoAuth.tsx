"use client";

import React from "react";
import SovereignMobileRegister from "@/components/sovereign/SovereignMobileRegister";
import SovereignDesktopAuth from "@/components/sovereign/SovereignDesktopAuth";

/**
 * /auth: the phone screen below 981px, the desktop screen (the Malik AI mark
 * rising from the water, the sign-in buttons on its dark side) above it.
 */
export function SovereignVideoAuth() {
  return (
    <>
      <SovereignMobileRegister />
      <SovereignDesktopAuth />
    </>
  );
}

export default SovereignVideoAuth;
