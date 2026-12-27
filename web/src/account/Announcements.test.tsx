import { Children, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CalendarDetail } from "./Announcements";
import type { Announcement } from "./api";

function makeAnnouncement(id: number, title: string, shareCode: string): Announcement {
  return {
    id,
    kind: "event",
    title,
    body: "Event details",
    shareCode,
    eventDate: "2026-12-24",
    endDate: null,
    startTime: "18:00",
    endTime: "20:00",
    location: "Redwood Hall",
    pinned: false,
    archived: false,
    authorName: "Ada",
    createdAt: "2026-12-20T18:00:00.000Z",
    updatedAt: "2026-12-20T18:00:00.000Z",
  };
}

describe("CalendarDetail", () => {
  const noopReload = async () => {};
  const noopClose = () => {};

  it("keys AnnouncementCard by event id so switching events resets local state", () => {
    const first = makeAnnouncement(1, "First event", "share_code_first_123456");
    const second = makeAnnouncement(2, "Second event", "share_code_second_12345");

    const firstTree = CalendarDetail({
      item: first,
      canWrite: false,
      reload: noopReload,
      onClose: noopClose,
    });
    const secondTree = CalendarDetail({
      item: second,
      canWrite: false,
      reload: noopReload,
      onClose: noopClose,
    });

    const firstCard = Children.toArray(firstTree.props.children).find(
      (child) => isValidElement(child) && "item" in (child.props as Record<string, unknown>)
    );
    const secondCard = Children.toArray(secondTree.props.children).find(
      (child) => isValidElement(child) && "item" in (child.props as Record<string, unknown>)
    );

    expect(isValidElement(firstCard) ? firstCard.key : null).toBe(".$1");
    expect(isValidElement(secondCard) ? secondCard.key : null).toBe(".$2");
  });

  it("renders Copy link initially", () => {
    const html = renderToStaticMarkup(
      <CalendarDetail
        item={makeAnnouncement(1, "First event", "share_code_first_123456")}
        canWrite={false}
        reload={noopReload}
        onClose={noopClose}
      />
    );
    expect(html).toContain(">Copy link</button>");
    expect(html).not.toContain("Link copied");
  });
});
