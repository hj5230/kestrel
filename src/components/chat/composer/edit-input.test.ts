// Regression: edit the stored user payload, including attachment-only messages, without staging files again.
import { expect, test } from "bun:test"
import { editInput } from "./edit-input"

const image = { type: "image" as const, mimeType: "image/png", data: "AA==" }
const file = { path: "/uploads/a.txt", name: "a.txt", size: 4, mimeType: "text/plain" }

test("editing a mixed message keeps the displayed text, image order, and session file references", () => {
  const edit = editInput(4, "caption", { role: "user", content: [{ type: "text", text: "expanded" }, image, { ...image, data: "AQ==" }], files: [file], timestamp: 1 }, "Image", 2)
  expect(edit.text).toBe("caption")
  expect(edit.images.map(i => [i.mimeType, i.data])).toEqual([["image/png", "AA=="], ["image/png", "AQ=="]])
  expect(edit.files[0].stored).toEqual(file)
  edit.images.splice(0)
  expect(edit.images).toEqual([])
})

test("image-only and legacy string messages seed independent drafts", () => {
  const edit = editInput(0, "", { role: "user", content: [image], timestamp: 1 }, "Image", 1)
  expect(edit.images).toHaveLength(1)
  expect(edit.text).toBe("")
  expect(editInput(1, "later", { role: "user", content: "later", timestamp: 2 }, "Image", 2).images).toEqual([])
})
