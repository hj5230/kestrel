import { describe, expect, test } from "bun:test"
import { computeImageBox, GALLERY_VISUAL_AREA, TARGET_VISUAL_AREA } from "./markdown-image"

describe("computeImageBox", () => {
  test("keeps constant visual area across landscape, square, and portrait regardless of pixel resolution", () => {
    const lowRes4x3 = computeImageBox(320 / 240, 640)
    const highRes4x3 = computeImageBox(4000 / 3000, 640)
    expect(lowRes4x3).toEqual(highRes4x3)

    const ratios = [16 / 9, 3 / 2, 4 / 3, 1, 3 / 4, 9 / 16]
    for (const r of ratios) {
      const box = computeImageBox(r, 640)
      const area = box.width * box.height
      // Within ~1.5% rounding tolerance of TARGET_VISUAL_AREA
      expect(Math.abs(area - TARGET_VISUAL_AREA) / TARGET_VISUAL_AREA).toBeLessThan(0.015)
    }
  })

  test("scales target area on narrow phone containers while preserving uniform area across ratios", () => {
    const mobileWidth = 340
    const landscape = computeImageBox(16 / 9, mobileWidth)
    const square = computeImageBox(1, mobileWidth)
    const portrait = computeImageBox(9 / 16, mobileWidth)

    expect(landscape.width).toBeLessThanOrEqual(mobileWidth)
    expect(square.width).toBeLessThanOrEqual(mobileWidth)
    expect(portrait.width).toBeLessThanOrEqual(mobileWidth)

    const areaL = landscape.width * landscape.height
    const areaS = square.width * square.height
    const areaP = portrait.width * portrait.height
    expect(Math.abs(areaL - areaS) / areaS).toBeLessThan(0.02)
    expect(Math.abs(areaP - areaS) / areaS).toBeLessThan(0.02)
  })

  test("clamps extreme aspect ratios and sizes gallery thumbnails consistently", () => {
    const banner = computeImageBox(12, 640)
    expect(banner.width).toBeLessThanOrEqual(640)
    expect(banner.height).toBeGreaterThanOrEqual(84)

    const galSquare = computeImageBox(1, 640, true)
    const galLand = computeImageBox(4 / 3, 640, true)
    expect(Math.abs(galSquare.width * galSquare.height - GALLERY_VISUAL_AREA) / GALLERY_VISUAL_AREA).toBeLessThan(0.02)
    expect(Math.abs(galLand.width * galLand.height - GALLERY_VISUAL_AREA) / GALLERY_VISUAL_AREA).toBeLessThan(0.02)
  })
})
