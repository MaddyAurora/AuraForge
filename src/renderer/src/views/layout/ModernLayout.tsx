import React, { type FC, useEffect } from "react";

import { useSwitchingProfile } from "../../hooks";
import { watchScrollActivity } from "../../ui/utils/scroll_activity/scrollActivity";
import { AuraSidebar } from "../components/aura_sidebar/AuraSidebar";
import { ModernContentPane } from "../components/content_pane/ContentPane";
import { GameArt } from "../components/game_art/GameArt";
import { Header } from "../components/Header/Header";
import { SpineProvider } from "../components/Spine/SpineContext";
import { DialogLayer } from "./DialogLayer";
import { LayoutContainer } from "./LayoutContainer";
import { ProfileSwitcher } from "./ProfileSwitcher";
import { PurgeNotifications } from "./purge_notifications/PurgeNotifications";
import { ToastContainer } from "./ToastContainer";
import { UIBlocker } from "./UIBlocker";

export const ModernLayout: FC<React.PropsWithChildren<unknown>> = () => {
  const switchingProfile = useSwitchingProfile();

  useEffect(() => watchScrollActivity(document), []);

  return (
    <SpineProvider>
      <PurgeNotifications />

      <LayoutContainer className="relative isolate flex h-full overflow-hidden bg-surface-base bg-[radial-gradient(circle_at_85%_0%,rgba(124,58,237,0.14),transparent_32%)]">
        <GameArt />

        <AuraSidebar />

        <div className="flex min-w-0 grow flex-col">
          <Header />

          <div className="flex min-h-0 grow">
            {switchingProfile ? <ProfileSwitcher /> : <ModernContentPane />}

            <DialogLayer />

            <ToastContainer />
          </div>
        </div>
      </LayoutContainer>

      <UIBlocker />
    </SpineProvider>
  );
};
