import React, { type ButtonHTMLAttributes, type ComponentType, type FC } from "react";

import { useWindowContext } from "@/contexts";
import { Icon, type IIconSource } from "@/ui/components/icon/Icon";
import { getIconProps } from "@/ui/components/icon/utils/icon_props/iconProps.util";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import { Typography } from "@/ui/components/typography/Typography";
import { joinClasses } from "@/ui/utils/joinClasses";

interface MenuButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: string;
  icon: IIconSource;
  isActive?: boolean;
  Badge?: ComponentType<React.PropsWithChildren<unknown>>;
}

export const MenuButton: FC<React.PropsWithChildren<MenuButtonProps>> = ({
  children,
  icon,
  isActive,
  Badge,
  ...props
}) => {
  const { menuIsCollapsed } = useWindowContext();

  return (
    <Tooltip content={children} disabled={!menuIsCollapsed} placement="right">
      <button
        // AuraForge: says which page is showing, not only by colour
        aria-current={isActive ? "page" : undefined}
        className={joinClasses([
          // AuraForge: 36px rows, so the sidebar's pages and Settings fit an ordinary window
          "relative flex h-9 items-center gap-x-3 rounded-lg px-3 text-left transition-colors",
          "hover:bg-surface-mid hover:text-neutral-moderate focus-visible:z-1",
          isActive ? "bg-primary-500/15 font-semibold text-primary-100" : "text-neutral-subdued",
        ])}
        {...props}
      >
        <Icon {...getIconProps(icon)} className="shrink-0" size="sm" />

        <Typography
          as="span"
          brand="none"
          className="grow truncate font-medium"
          typographyType="body-sm"
        >
          {children}
        </Typography>

        {Badge && <Badge />}
      </button>
    </Tooltip>
  );
};
