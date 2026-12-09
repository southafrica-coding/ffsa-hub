/**
 * Planning Center Services fixtures for the run-sheet loader.
 * Shape follows the Services API Item, ItemNote, Arrangement, Song and Plan
 * Note resources (2018-11-01). Person ids and contact details are not included.
 */
import { PCO_FIXTURE_PLANS } from "./pco-services.fixtures";

export { PCO_FIXTURE_PLANS };

export const PCO_FIXTURE_PLAN_ITEMS = {
  data: [
    {
      type: "Item",
      id: "item-header-pre",
      attributes: {
        title: "Before the service",
        sequence: 1,
        item_type: "header",
        length: 0,
        service_position: "pre",
        description: null,
      },
      relationships: { item_notes: { data: [] } },
    },
    {
      type: "Item",
      id: "item-soundcheck",
      attributes: {
        title: "Sound Check",
        sequence: 2,
        item_type: "item",
        length: 1800,
        service_position: "pre",
        description: "Jack Kilman leads. Call +27 82 123 4567 or jack.kilman@example.test if late.",
      },
      relationships: {
        item_notes: { data: [{ type: "ItemNote", id: "note-pp" }] },
      },
    },
    {
      type: "Item",
      id: "item-header-during",
      attributes: {
        title: "Service",
        sequence: 3,
        item_type: "header",
        length: 0,
        service_position: "during",
        description: null,
      },
      relationships: { item_notes: { data: [] } },
    },
    {
      type: "Item",
      id: "item-welcome-song",
      attributes: {
        title: "Welcoming & Going in to Worship",
        sequence: 4,
        item_type: "song",
        length: 300,
        service_position: "during",
        description: null,
        key_name: "G",
      },
      relationships: {
        arrangement: { data: { type: "Arrangement", id: "arr-1" } },
        song: { data: { type: "Song", id: "song-1" } },
        item_notes: { data: [] },
      },
    },
    {
      type: "Item",
      id: "item-media",
      attributes: {
        title: "Offering video",
        sequence: 5,
        item_type: "media",
        length: 90,
        service_position: "during",
        description: "<p>Play the <strong>mp4</strong>.</p>",
      },
      relationships: { item_notes: { data: [] } },
    },
    {
      type: "Item",
      id: "item-after",
      attributes: {
        title: "Set-Down @ Feather Hill",
        sequence: 6,
        item_type: "item",
        length: null,
        service_position: "post",
        description: null,
      },
      relationships: {
        item_notes: { data: [{ type: "ItemNote", id: "note-after" }] },
      },
    },
  ],
  included: [
    { type: "Arrangement", id: "arr-1", attributes: { name: "Standard" } },
    { type: "Song", id: "song-1", attributes: { title: "Welcoming & Going in to Worship", author: "Davis Crouch" } },
    {
      type: "ItemNote",
      id: "note-pp",
      attributes: { category_name: "Point person", content: "Jack Kilman<br>jack.kilman@example.test" },
    },
    {
      type: "ItemNote",
      id: "note-after",
      attributes: {
        category_name: "Notes",
        content: "Transportation with Wikus Roestorf. Phone 082 555 0100.",
      },
    },
  ],
};

export const PCO_FIXTURE_PLAN_NOTES = {
  data: [
    { type: "PlanNote", id: "pn-1", attributes: { category_name: "Rooms", content: "Big Hall · Chapel" } },
    { type: "PlanNote", id: "pn-2", attributes: { category_name: "Rows", content: "20" } },
    {
      type: "PlanNote",
      id: "pn-3",
      attributes: { category_name: "Contact", content: "Email pastor@example.test or +27111222333." },
    },
  ],
};
