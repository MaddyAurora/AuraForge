"""Draws the app's older icon sets from Google's Material Symbols (Apache License 2.0).

    python tools/make-icons.py

To change an icon, change its name below and run this again. The names are the ones on
https://fonts.google.com/icons, drawn solid unless ":outline" follows. Icons that aren't listed
here are kept as they are in the file. Needs Python with fontTools and brotli, and the repo's npm
packages.
"""

import re
import sys
from pathlib import Path

from fontTools.misc.transform import Transform
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
FONT = "material-symbols/material-symbols-outlined.woff2"

SETS = {
    "assets/fonts/icons.svg": """
        uic-sample=anchor clipboard-copy=content_copy sort-none=unfold_more
        sort-down=keyboard_arrow_down search-down=keyboard_arrow_down sort-up=keyboard_arrow_up
        search-up=keyboard_arrow_up window-close=close spinner=progress_activity
        endorse-disabled=close close=close toggle-disabled=close download=download conflict=bolt
        toggle-enabled=check feedback-success=check feedback-warning=warning close-slim=close
        warning=warning feedback-error=warning feedback-info=info input-cancel=close
        input-confirm=check dialog-error=error dialog-question=help game=sports_esports
        search=search dialog-info=info savegame=save mods=build notifications=notifications
        plugin-master=star profile=badge plugin-cleaned=water_drop plugins=add_circle
        add=add_circle plugin-dont-clean=gpp_bad hide=visibility_off plugin-light=eco
        remove=do_not_disturb_on highlight=visibility show=visibility inspect=visibility
        about=info details=info plugin-clean=cleaning_services layout-grid=grid_view
        layout-list=view_list launch-simple=play_arrow logout=logout settings=settings
        resume=play_arrow select-install=add_box activate=check pause=pause
        drag-handle=drag_indicator browse=folder_open user=account_circle deploy=link link=link
        stop=stop purge=link_off extensions=extension feedback=chat clone=file_copy
        open-ext=folder pane-left=chevron_left pane-right=chevron_right
        import=vertical_align_bottom dashboard=speed open-in-browser=open_in_browser
        refresh=refresh edit=edit folder-download=folder_zip install=add_box
        start-install=add_box deselect=indeterminate_check_box riffle=menu
        placeholder-image=image locked=lock highlight-conflict=bolt unlocked=lock_open
        highlight-shield=shield bookmark=bookmark checkbox-unchecked=check_box_outline_blank
        highlight-temple=account_balance highlight-lab=science checkbox-checked=check_box
        highlight-home=home connection=lan highlight-person=person highlight-flag=flag
        highlight-patch=healing highlight-visuals=palette highlight-map=map
        highlight-tool=construction highlight-ui=desktop_windows recover=healing
        workaround=healing transfer=move_group expand-all=expand_content
        collapse-all=collapse_content changelog=receipt_long swap=swap_horiz parse-failed=block
        sad=sentiment_dissatisfied executable=terminal folder-add=create_new_folder
        auto-update=cloud_download showhide-up=keyboard_arrow_up
        showhide-left=keyboard_arrow_left groups=account_tree author=person_edit completed=check
        attention-required=warning showhide-down=keyboard_arrow_down menu=more_vert
        game-menu=more_vert in-progress=more_horiz launch=open_in_new
        showhide-right=keyboard_arrow_right nav-forward=arrow_forward milestone=footprint
        override=priority_high nav-back=arrow_back video=videocam idea=lightbulb
        incompatible=warning contributor=group archive=inventory_2 smart=psychology
        announcements=campaign official=verified support=support_agent
        report=assignment_turned_in extension-render-failed=warning undo=undo merge=merge
        tags=sell filter-dependencies=account_tree disconnected=wifi_off track=pets
        turn-s=subdirectory_arrow_right history=history ghost=skull onoff=power_settings_new
        expand-overlay=keyboard_arrow_down corner-handle=texture
        autosort-disabled=playlist_remove autosort-enabled=playlist_add_check
        collapse-overlay=remove window-minimize=minimize window-restore=filter_none:outline
        window-maximize=crop_square:outline endorse-yes=thumb_up endorse-maybe=thumb_up:outline
        endorse-no=thumb_down comments=sms toggle-uninstalled=delete plugin-native=lock
        launch-application=play_circle bug=bug_report delete=delete categories=sell
        loot-sort=swap_vert filter=filter_alt download-speed=speed clipboard=content_paste
        spinner_new=progress_activity
    """,
    "assets/fonts/collections.svg": """
        collection-export=redeem collection-edit=featured_seasonal_and_gifts collection=stacks
        collection-first=keyboard_double_arrow_left collection-last=keyboard_double_arrow_right
        collection-previous=chevron_left collection-next=chevron_right health=vital_signs
        revision=description requires=priority_high recommends=question_mark upload=upload
        options=tune vote-up=arrow_upward vote-down=arrow_downward
    """,
    "extensions/mod-content/src/icons.svg": """
        shader=auto_awesome mesh=deployed_code texture=texture music=music_note
        script=description executable=terminal config=build map=map animation=directions_walk
        plugin=add_circle interface=web_asset extender=attach_file archive=inventory_2
    """,
}

# Pictures with a file of their own: file, icon name, size, color.
SMALL = 'width="24" height="24"'
PICTURES = [
    ("assets/images/collectionicon.svg", "stacks", 'width="100%" height="100%"', "#000000"),
    ("tools/stackmap/media/paste-dark.svg", "content_paste", SMALL, "#ffffff"),
    ("tools/stackmap/media/paste-light.svg", "content_paste", SMALL, "#111111"),
    ("tools/stackmap/media/version-dark.svg", "call_split", SMALL, "#ffffff"),
    ("tools/stackmap/media/version-light.svg", "call_split", SMALL, "#111111"),
]


def main():
    folders = (ROOT / "node_modules/.pnpm").glob("material-symbols@*/node_modules")
    font_file = next((f / FONT for f in sorted(folders) if (f / FONT).exists()), None)
    if font_file is None:
        sys.exit("Material Symbols isn't installed. Run `pnpm install` first.")
    font = TTFont(font_file)
    filled = font.getGlyphSet(location={"FILL": 1})
    outlined = font.getGlyphSet(location={"FILL": 0})
    # A font's y axis points up and an SVG's points down.
    to_svg = Transform(1, 0, 0, -1, 0, font["head"].unitsPerEm)

    def glyph(icon):
        name, _, style = icon.partition(":")
        if name not in filled:
            sys.exit(f"Material Symbols has no icon named {name}.")
        return (outlined if style == "outline" else filled)[name]

    def draw(name):
        pen = SVGPathPen(filled, ntos=lambda n: f"{n:.0f}")
        glyph(name).draw(TransformPen(pen, to_svg))
        return pen.getCommands()

    def view(name):
        """Trims the empty edge Material Symbols leave, but never into the drawing."""
        pen = BoundsPen(filled)
        glyph(name).draw(TransformPen(pen, to_svg))
        left, top, right, bottom = pen.bounds
        edge = max(0, int(min(80, left, top, 960 - right, 960 - bottom)))
        return f"{edge} {edge} {960 - 2 * edge} {960 - 2 * edge}"

    for file, listed in SETS.items():
        names = dict(pair.split("=") for pair in listed.split())
        path = ROOT / file
        text = path.read_text(encoding="utf-8")
        for icon, name in names.items():
            symbol = (
                f'<symbol id="icon-{icon}" viewBox="{view(name)}">'
                f'<path d="{draw(name)}"/></symbol>'
            )
            pattern = rf'<symbol\b[^>]*\bid="icon-{re.escape(icon)}"[^>]*>.*?</symbol>'
            text, count = re.subn(pattern, lambda _: symbol, text, flags=re.S)
            if count != 1:
                sys.exit(f"{file} has {count} icons named {icon}, not one.")
        path.write_text(text, encoding="utf-8", newline="\n")
        print(f"{file}: {len(names)} icons")

    for file, name, size, color in PICTURES:
        (ROOT / file).write_text(
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view(name)}" '
            f'{size} fill="{color}">\n'
            f'  <path d="{draw(name)}"/>\n</svg>\n',
            encoding="utf-8",
            newline="\n",
        )


main()
