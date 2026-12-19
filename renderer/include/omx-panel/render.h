/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Pau Aliagas <linuxnow@gmail.com>
 */
/**
 * @file render.h
 * @brief The panel renderer: one C library that draws a panel description (what
 * `omx-panel layout` writes, tools/panel-description.mjs) in the omx look, into a plain CPU pixel
 * buffer. Every surface that shows a plugin's panel draws through it: a plugin window (the buffer is
 * blitted into it), a host-embedded inline view at the size the host gives, and a buffer another
 * process ships to the console. docs/renderer.md has the design.
 *
 * The description says what is on the panel; the host says what each control currently reads: its
 * position along its travel (0..1) and the text its plugin formats for that value. The renderer
 * formats no value and reads no travel, so the panel of any plugin, ours or a third party's, is drawn
 * the same way.
 *
 * Nothing here is thread-safe on one view; two views share nothing.
 */
#ifndef OMX_PANEL_RENDER_H
#define OMX_PANEL_RENDER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** A pixel in a buffer: four 8-bit channels in the order named, the colour premultiplied by its alpha (the default,
 * what a compositor blends) or straight (what a PNG holds). */
typedef enum omx_panel_pixel_format {
  OMX_PANEL_PIXEL_RGBA8_PREMULTIPLIED = 0,
  OMX_PANEL_PIXEL_BGRA8_PREMULTIPLIED = 1,
  OMX_PANEL_PIXEL_RGBA8_STRAIGHT = 2,
  OMX_PANEL_PIXEL_BGRA8_STRAIGHT = 3,
} omx_panel_pixel_format_t;

/** A buffer the caller owns: `height` rows of `stride` bytes, each row's first `width` pixels drawn.
 * `scale` is device pixels per logical pixel (1, 2, 1.5 ...): the panel's geometry is in logical px. */
typedef struct omx_panel_buffer {
  uint8_t *pixels;
  uint32_t width;
  uint32_t height;
  uint32_t stride;
  double scale;
  omx_panel_pixel_format_t format;
} omx_panel_buffer_t;

/** What a view is made from, as bytes in memory (nothing is read from disk):
 *  - `description_json`: the panel description, `omx-panel layout` output;
 *  - `look_json`: the look's resolved tokens, tools/look.json;
 *  - `geometry_json`: the face's geometry and text sizes, tools/look/geometry.json;
 *  - `font`, `font_size`: the TrueType file the look names (`--font-file`);
 *  - `gestures_json`: omx-panel's schema/gestures.json (optional: only input reads it).
 * Each is copied or parsed at create; the caller may free them afterwards. */
typedef struct omx_panel_sources {
  const char *description_json;
  const char *look_json;
  const char *geometry_json;
  const uint8_t *font;
  size_t font_size;
  /* `gestures_json`: schema/gestures.json, the one declaration of the gestures and their timings. NULL draws all the same;
   * input then refuses by name (OMX_PANEL_REFUSED_NO_TABLE). The renderer keeps no timing or threshold of its own. */
  const char *gestures_json;
} omx_panel_sources_t;

typedef struct omx_panel_view omx_panel_view_t;

/** A view of one panel, or NULL with the reason in `err` (NUL-terminated, cut to `err_size`). */
omx_panel_view_t *omx_panel_view_create(const omx_panel_sources_t *sources, char *err, size_t err_size);

/** The same, reading the description from `description_path` and the look, geometry and font from
 * `data_dir`: omx-panel's tools directory (the source tree's tools/, or the installed
 * share/omx-panel/tools). */
omx_panel_view_t *omx_panel_view_create_from_files(const char *description_path, const char *data_dir, char *err,
                                                   size_t err_size);

/** The same with the description in memory (`description_json`, `omx-panel layout`'s output): a plugin that carries its own.
 * @param description_json the panel description, NUL-terminated
 * @param data_dir omx-panel's tools directory, the look, geometry and font read from it
 * @param err where the reason is written when no view is made (NUL-terminated, cut to `err_size`)
 * @param err_size the size of `err`
 * @return the view, or NULL with the reason in `err` */
omx_panel_view_t *omx_panel_view_create_from_data(const char *description_json, const char *data_dir, char *err, size_t err_size);

void omx_panel_view_destroy(omx_panel_view_t *view);

/** The controls, in the description's order: their count, and the index of the one named `symbol`
 * (-1 when there is none). */
uint32_t omx_panel_view_count(const omx_panel_view_t *view);
int32_t omx_panel_view_find(const omx_panel_view_t *view, const char *symbol);
/** The symbol of control `index` (owned by the view), or NULL. */
const char *omx_panel_view_symbol(const omx_panel_view_t *view, uint32_t index);

/** The head: the maker and the plugin's name, both UTF-8. NULL leaves one empty. */
void omx_panel_view_set_title(omx_panel_view_t *view, const char *brand, const char *name);
/** Whether the face has its head (the maker, the name, the accent rule and dot, `headH` tall): true, the default, or false,
 * where the sections start at the top of the face (`pad`), so a one-control face is the control, its label and its value.
 * @param view the view
 * @param shown whether the head is drawn */
void omx_panel_view_set_head(omx_panel_view_t *view, bool shown);

/** A control's current reading: `fraction` its place along its travel (0 the minimum, 1 the
 * maximum, clamped), `text` what its plugin shows for the value (NULL for none). A switch is on from
 * 0.5; a meter fills to the fraction. */
bool omx_panel_view_set_value(omx_panel_view_t *view, uint32_t index, double fraction, const char *text);

/** The description's meters (`meters`): their count, and the index of the one named `symbol` (-1 when there is none). A meter that is
 * a control of a section is that control's reading; the others are drawn in a band below the sections, a bar and a marker over the
 * description's range, captioned with the label, the range and its unit. */
uint32_t omx_panel_view_meter_count(const omx_panel_view_t *view);
int32_t omx_panel_view_meter_find(const omx_panel_view_t *view, const char *symbol);

/** A meter's reading, `value` in the meter's own unit as its source gives it, and `elapsed` the seconds since the last draw tick. The bar
 * is the value over the description's range (a gain reduction grows from 0 dB); the marker holds the peak (the deepest reduction) and
 * falls by elapsed time at the rate of omx-dsp's data/primitives/meter.json (`fallDbPerSecond`, read when the renderer is built, never
 * copied), silence included. Until a reading is set the frame and its caption stand. False for an index past the meters, or a value
 * or elapsed time that is not finite (or is negative). */
bool omx_panel_view_set_meter(omx_panel_view_t *view, uint32_t index, double value, double elapsed);

/** A meter's clip at a draw tick: `clip` whether its source reported a clip since the last tick. The clip word is omx-dsp's view law
 * (omx_meter_view_clip of <omx-dsp/mix/meter_view.h>): a clip lights it and it stays lit across ticks until
 * omx_panel_view_clear_clip(). A meter whose description does not say `clip: true` has no clip word and never lights one, whatever
 * its source says. A meter of the band with a clip word draws it as a lamp at its frame's top right.
 * @param view the view
 * @param index the meter's index
 * @param clip whether its source reported a clip since the last tick
 * @return false for an index past the meters
 * PRE: none (a null view or an index past the meters is answered false).
 * POST: true for a meter of the view; a clip on a meter with a clip word leaves its word lit. */
bool omx_panel_view_set_clip(omx_panel_view_t *view, uint32_t index, bool clip);
/** Clear meter `index`'s clip word (omx_meter_view_clip_clear: the operator's gesture, or a reset).
 * @param view the view
 * @param index the meter's index
 * @return false for an index past the meters */
bool omx_panel_view_clear_clip(omx_panel_view_t *view, uint32_t index);
/** Whether meter `index`'s clip word is lit.
 * @param view the view
 * @param index the meter's index
 * @return whether it is lit; false for a meter without one, or an index past the meters */
bool omx_panel_view_meter_clip(const omx_panel_view_t *view, uint32_t index);

/** A selector's reading: option `at` of `count`, and its label. */
bool omx_panel_view_set_choice(omx_panel_view_t *view, uint32_t index, uint32_t at, uint32_t count, const char *text);

/** The points of display `display` (its index among the description's `displays`), ascending in x: for an `eq_response` x in Hz (above
 * zero, drawn on a log axis) and y in dB; for a `transfer_curve` input dB and output dB. They are what the host computed
 * (`omx_curve_points` or its twin): the renderer scales them to the frame and draws the stroke, computes nothing, and prints the
 * display's `basis` word (`exact` or `modelled`) in the caption place. Until points are set the frame and the caption stand. False,
 * changing nothing, for an index with no curve on the panel, fewer than two points, a value that is not finite, an x that does not
 * ascend; on a `time_response` two points may share one time (a vertical step: omx-dsp's onset anchors at a reverb's predelay) and
 * only a time that goes back is refused. The points are copied. */
bool omx_panel_view_set_curve(omx_panel_view_t *view, uint32_t display, const double *x, const double *y, uint32_t n);

/** The stems of a `time_response` display: one per tap of a delay's train (the processing-view spec, amendment 2026-09-16h), its time
 * in ms from 0 and its level in dB (a unit impulse in is 0 dB; the picture's floor is -60 dB), its `shade` 0..1 (the tone's darkening,
 * 1 full), and its leg letter (`L`, `R`, or a space for both). Drawn as a segment from the floor to the level, dimmed by the shade,
 * the letter above; the envelope of the same display, when the host sets one, is its curve (`omx_panel_view_set_curve`, x in ms from
 * 0 and y in dB), and the two share one axis whose end is the last point or stem. False, changing nothing, for a display that is no
 * time response, a time below 0, a level or shade that is not finite, a shade outside 0..1. Zero stems clear them. The arrays are
 * copied. */
bool omx_panel_view_set_stems(omx_panel_view_t *view, uint32_t display, const double *t_ms, const double *db, const double *shade,
                              const char *letters, uint32_t n);

/** The marks of display `display`, an `eq_response`: one per band a planter owns (not the operator's), at its frequency in Hz (above zero) and
 * its own depth in dB, with the one letter of its planter (`letters`, one char each). Drawn as a disc on the curve's axes and the letter
 * above it, with the points' axes. The marks come from the host with the points; the renderer infers none and, with none set, draws none.
 * False, changing nothing, for an index with no curve or no log axis, or a frequency that is not above zero or a value not finite. */
bool omx_panel_view_set_marks(omx_panel_view_t *view, uint32_t display, const double *freq, const double *depth, const char *letters, uint32_t n);

/** The console's tap modes: which of the two taps of a spectrum is shown. PRE is what a processor is given, POST what it gives. */
typedef enum omx_panel_tap_mode {
  OMX_PANEL_TAP_PRE = 0,
  OMX_PANEL_TAP_POST = 1,
  OMX_PANEL_TAP_BOTH = 2,
} omx_panel_tap_mode_t;

/** The spectrum of display `display`, an `eq_response`: `n` bands at their centres in Hz (above zero, ascending) and, per tap the
 * mode shows, each band's level in dBFS (finite, or -INFINITY for silence, drawn as nothing); `peak_db` is the peak of the FILLED
 * tap (PRE in OMX_PANEL_TAP_PRE, POST otherwise), for the clip tick. A tap the mode does not show may be NULL. PRE and POST fill
 * the one tap they show; BOTH fills POST and draws PRE as a dim reference line; with `delta` (BOTH only) the two are full-strength
 * lines and the gap between them is filled as the console's pre-to-post delta, a wedge per pair of neighbouring bands in the
 * boost or the cut colour role, its opacity from 45 % to 90 % with its strength (omx-dsp's omx_rta_band_delta: the deadband,
 * the sign and the strength are its). The level window is [db_min, db_max] with a graticule line every grid_db, as the host
 * declares them (omx-dsp's RTA_LEVEL_DB_MIN/MAX and RTA_LEVEL_GRID_DB). While a spectrum is set the display is drawn on the
 * console analyser's axes: the curve's log frequency axis, ONE dB graticule (the level window's), the spectrum under the curve
 * and the marks, and the curve's gain parked with 0 dB at the window's middle. n == 0 clears it and the display returns to its
 * own curve axis. False, changing nothing, for an index with no log axis, an hz not above zero or not ascending, a mode outside
 * the three, a tap the mode shows given as NULL, `delta` without OMX_PANEL_TAP_BOTH, a non-finite window, db_min >= db_max or
 * grid_db <= 0. The values are copied. */
bool omx_panel_view_set_spectrum(omx_panel_view_t *view, uint32_t display, const double *hz, const double *pre_db,
                                 const double *post_db, const double *peak_db, uint32_t n, omx_panel_tap_mode_t mode,
                                 bool delta, double db_min, double db_max, double grid_db);

/** A governing control's integer value. A control the description shows only for certain values of another (its
 * `visibleWhen` and `mask`, a declared panel's visibleWhen) is shown while bit `value` of its mask is set: a hidden
 * control takes no cell and is not drawn, and a section left with none takes no space. Until it is set, each reads the
 * governing control's come-up value (`visibleWhen.default`). False when no control of the panel is governed by `symbol`. */
bool omx_panel_view_set_integer(omx_panel_view_t *view, const char *symbol, int64_t value);

/** Whether control `index` is shown at the current governing values. */
bool omx_panel_view_visible(const omx_panel_view_t *view, uint32_t index);
/* How many of the first repeated group's matrix columns a surface `width` px wide shows at `scale`, as many as fit: the group
 * model's visibleColumns (max(1, floor(width / column)), at most the matrix's columns, the count's closed-up instances not
 * counted). 0 when the panel has no matrix. */
uint32_t omx_panel_view_visible_columns(const omx_panel_view_t *view, uint32_t width, double scale);

/** The size, in logical px, the panel is laid out at with nothing to fit: what a window opens at. */
void omx_panel_view_natural_size(const omx_panel_view_t *view, uint32_t *width, uint32_t *height);

/** Where control `index` sits when the panel is drawn into a buffer of width x height device px at `scale`: its cell,
 * as x, y, width and height in device px. What a pointer event is hit-tested against. False for a hidden control. */
bool omx_panel_view_control_rect(const omx_panel_view_t *view, uint32_t width, uint32_t height, double scale, uint32_t index,
                                 double rect[4]);

/** Draw the panel into `buffer`, every pixel of it: what the panel does not cover is transparent.
 * At the natural size (times its scale) the panel is drawn as laid out. Any other buffer gets the controls a row and
 * the columns its sections flow into that draw it largest, at the factor that fits it, in the top-left corner: smaller,
 * or larger up to the geometry's fill.maxScale, every widget grown by the one factor (docs/renderer.md). False, drawing nothing, for a buffer that is not one (no pixels, a zero
 * size, a stride under four bytes a pixel, a scale that is not positive, a format that is not one). */
bool omx_panel_view_draw(omx_panel_view_t *view, const omx_panel_buffer_t *buffer);

/** A rectangle of a buffer, in device px: `width` x `height` from (`x`, `y`) at the buffer's top-left. */
typedef struct omx_panel_rect {
  uint32_t x;      /**< the left edge */
  uint32_t y;      /**< the top edge */
  uint32_t width;  /**< the width */
  uint32_t height; /**< the height */
} omx_panel_rect_t;

/** Draw only what changed since the last draw into this buffer, and say where. The buffer must be the one the last draw of this
 * view went into, still holding that draw: the view repaints the rectangles it reports (each cleared to transparent and drawn again, as
 * a full draw draws them) and leaves every other byte as it is, so the pixels equal a full draw of the same state.
 * What marks a rectangle is a change of what the view would draw there: a control's reading or text, a meter's bar or marker, a
 * display's points, stems, marks or spectrum, the title, a governing value that shows or hides a control (the cell that moved or
 * went, as it was and as it is). One changed control reports its own cell and nothing else; nothing changed reports none.
 *
 * A full draw stands for the first frame, a buffer that is not the last draw's (another address, size, stride, scale or pixel
 * format), a resize, and a panel whose overall size changed: the whole buffer is then drawn and reported as one rectangle. A host
 * that did not keep the last draw's bytes calls omx_panel_view_draw, which always draws the whole buffer.
 *
 * Up to `cap` rectangles are written to `rects` (cap >= 1); a draw with more changes than that reports their covering rectangles
 * (merged, never dropped). `*count` is how many were written.
 * @param view the view
 * @param buffer the buffer the last draw of this view went into, still holding it
 * @param rects where the rectangles drawn again are written
 * @param cap how many `rects` can hold, at least 1
 * @param count where how many were written is written
 * @return false, drawing nothing, for a buffer omx_panel_view_draw refuses, a NULL `rects` or `count`, or a `cap` of 0 */
bool omx_panel_view_draw_dirty(omx_panel_view_t *view, const omx_panel_buffer_t *buffer, omx_panel_rect_t *rects, size_t cap,
                               size_t *count);

/* ------------------------------------------------------------------------------------------------- input
 * One gesture vocabulary (one-panel spec 7.8, docs/panel-gestures.md, schema/gestures.json): the renderer maps a pointer, a wheel,
 * an encoder detent or a key onto it and answers each call with the control, its value, and the gesture's begin and end. It reads
 * every timing, threshold and table cell from gestures.json and keeps none; the arithmetic is gesture.c's (omx-panel/gesture.h), the one implementation that tools/gestures.mjs answers equal to.
 *
 * Positions are in the panel's logical px, the layout's (the buffer's device px divided by the scale it was laid out at). A
 * control's value is its fraction along its travel (the layout's cell) and, once the host has given the control's travel, the value
 * in its own unit. The renderer does not format or send a value: the host does, and its read-back (`omx_panel_view_set_value`)
 * replaces what the gesture drew.
 */

typedef enum omx_panel_pointer {
  OMX_PANEL_POINTER_TOUCH = 0,
  OMX_PANEL_POINTER_MOUSE = 1,
  OMX_PANEL_POINTER_PEN = 2,
  OMX_PANEL_POINTER_FADER = 3, /* a touch-sensed hardware fader */
} omx_panel_pointer_t;

typedef enum omx_panel_event_kind {
  OMX_PANEL_EVENT_DOWN = 0,   /* a press of pointer `pointer` at x, y */
  OMX_PANEL_EVENT_MOVE = 1,   /* the pointer moved; `fine` marks a fine drag */
  OMX_PANEL_EVENT_UP = 2,
  OMX_PANEL_EVENT_WHEEL = 3,  /* n notches (a negative n the other way); at x, y when `control` is -1 */
  OMX_PANEL_EVENT_DETENT = 4, /* n encoder detents; `encoder` 3 is a handle's Q */
  OMX_PANEL_EVENT_KEY = 5,    /* `key`; `shift` takes the coarse step, a handle's second */
} omx_panel_event_kind_t;

typedef enum omx_panel_key {
  OMX_PANEL_KEY_BACKSPACE = 0,
  OMX_PANEL_KEY_UP = 1,
  OMX_PANEL_KEY_DOWN = 2,
  OMX_PANEL_KEY_LEFT = 3,
  OMX_PANEL_KEY_RIGHT = 4,
} omx_panel_key_t;

typedef struct omx_panel_event {
  double t_ms; /* the surface's clock; only differences are read */
  omx_panel_event_kind_t kind;
  uint32_t pointer; /* the pointer's id, for down, move and up */
  omx_panel_pointer_t type;
  double x, y;
  bool fine;       /* a move: a fine drag */
  int32_t n;       /* a wheel or a detent: the notches, signed */
  bool coarse;     /* a wheel or a detent: coarse */
  int32_t encoder; /* a detent: which encoder (3 is the second) */
  omx_panel_key_t key;
  bool shift;
  /* the control a wheel, a detent or a key is for (a handle's, any of its three; a bar's, that bar): -1 takes the control at x, y
   * for a wheel, and for a key or a detent the bar a tap last selected */
  int32_t control;
} omx_panel_event_t;

/** The words of docs/panel-gestures.md. */
typedef enum omx_panel_word {
  OMX_PANEL_WORD_NONE = 0,
  OMX_PANEL_WORD_DRAG,
  OMX_PANEL_WORD_FINE,
  OMX_PANEL_WORD_STEP,
  OMX_PANEL_WORD_SECOND,
  OMX_PANEL_WORD_RESET,
  OMX_PANEL_WORD_MORE,
  OMX_PANEL_WORD_SELECT,
  OMX_PANEL_WORD_TOGGLE,
  OMX_PANEL_WORD_PAINT,
} omx_panel_word_t;

/** The name of a gesture word as schema/gestures.json spells it ("drag", "fine", ...), the name the panel's own
 * command writes; "" for OMX_PANEL_WORD_NONE and NULL for a value that is no word. A host that is not JavaScript reads
 * the names here instead of keeping a list of its own (#23). */
const char *omx_panel_word_name(omx_panel_word_t word);

/** Why an event was refused, by the rule that refused it (the reference's GESTURE_* codes). */
typedef enum omx_panel_refusal {
  OMX_PANEL_REFUSED_NONE = 0,
  OMX_PANEL_REFUSED_READ_ONLY,       /* a read-only control takes no gesture */
  OMX_PANEL_REFUSED_CONTROL_OWNED,   /* it belongs to the pointer, or the stepper's claim, that has it */
  OMX_PANEL_REFUSED_NO_DEFAULT,      /* reset, and the control declares no default */
  OMX_PANEL_REFUSED_NOT_IN_TABLE,    /* the widget has no such input */
  OMX_PANEL_REFUSED_HOLD_SHORT,      /* released before the safety hold */
  OMX_PANEL_REFUSED_NO_TARGET,       /* a step with no bar or handle member to take it */
  OMX_PANEL_REFUSED_NO_TABLE,        /* the view was given no (or an unreadable) gestures.json */
  OMX_PANEL_REFUSED_BAD_SETTING,     /* an unknown timing, or one not above zero */
  OMX_PANEL_REFUSED_HOLD_BELOW_FLOOR, /* a safety hold shorter than the declared floor */
  OMX_PANEL_REFUSED_PAINT_REQUIRED,  /* painting is required on touch */
} omx_panel_refusal_t;

/** A control's value after a call: its place along its travel and, in its own unit, what the host's travel makes of it. */
typedef struct omx_panel_change {
  uint32_t control;
  double fraction;
  double value;
} omx_panel_change_t;

/** What a call did. `gesture` is 0 when none was touched. A gesture's `begin_ms` is where it began (a drag, the press), `end_ms` the
 * last event that moved it (the release when `ended`); `shown_until_ms` how long its value text stays clear of the finger (the
 * release, or through the claim after a step). `undo` is set when the gesture has changed a value: one gesture id is one undo entry. */
typedef struct omx_panel_answer {
  omx_panel_word_t word;
  uint32_t gesture;
  double begin_ms, end_ms, shown_until_ms;
  bool ended;
  bool undo;
  bool cancelled;       /* a release outside the target: nothing happened */
  omx_panel_refusal_t refusal;
  int32_t selected;     /* the control a tap selected in this call (a bar; a handle's frequency control), else -1 */
} omx_panel_answer_t;

/** A control's travel in its own unit, which the host gives (the layout carries none): `min` and `max`, a `def` where `has_def`,
 * `log` for a logarithmic travel, a declared `step` (0 for none: a step is then 1% of the travel), `integer` for a stepped one. */
typedef struct omx_panel_travel {
  double min, max, def, step;
  bool has_def, log, integer;
} omx_panel_travel_t;

/** The box the panel is laid out in (the geometry every position is in) and the scale it is drawn at. Needed before input. */
bool omx_panel_view_set_surface(omx_panel_view_t *view, uint32_t width, uint32_t height, double scale);
bool omx_panel_view_set_travel(omx_panel_view_t *view, uint32_t index, const omx_panel_travel_t *travel);
/** A read-only control takes no gesture (a meter, a display and a curve never do). */
bool omx_panel_view_set_read_only(omx_panel_view_t *view, uint32_t index, bool read_only);
/** A control that acts only when held the safety hold (docs/panel-gestures.md). */
bool omx_panel_view_set_hold(omx_panel_view_t *view, uint32_t index, bool hold);
/** A curve handle bound by roles: the frequency, gain and Q controls, its target (x, y, w, h) and the plot's size (w, h), in logical px.
 * The renderer draws no handle, so the surface places it. False for an index out of range or a handle already bound to a control. */
bool omx_panel_view_set_handle(omx_panel_view_t *view, uint32_t freq, uint32_t gain, uint32_t q, const double target[4], const double plot[2]);
/** A surface's own timing over the declared default: `longPressMs`, `doubleTapMs`, `palmGuardMs`, `safetyHoldMs` (lengthened, never
 * shortened below the declared floor), `claimMs`. Anything else, or a time not above zero, is refused by name. */
omx_panel_refusal_t omx_panel_view_set_timing(omx_panel_view_t *view, const char *name, double ms);
/** Painting across a bar group: required on touch (`touch` false is refused), optional with a mouse. */
omx_panel_refusal_t omx_panel_view_set_paint(omx_panel_view_t *view, bool touch, bool mouse);

/** Answer one event. The controls whose value it changed are written to `changes` (up to `cap`); the return is how many changed. The
 * view's own readings follow (the drawn value follows the finger). `answer` may be NULL. */
size_t omx_panel_view_input(omx_panel_view_t *view, const omx_panel_event_t *event, omx_panel_change_t *changes, size_t cap,
                            omx_panel_answer_t *answer);
/** Advance the clock without an event: a press held the long-press time becomes `more`. A call with an event does it first. */
size_t omx_panel_view_tick(omx_panel_view_t *view, double t_ms, omx_panel_change_t *changes, size_t cap, omx_panel_answer_t *answer);

/** The gestures so far, oldest first, and one of them with the controls it changed. False for an index out of range. */
typedef struct omx_panel_gesture {
  uint32_t id;
  omx_panel_word_t word;
  double begin_ms, end_ms, shown_until_ms;
  bool fine;
} omx_panel_gesture_t;
uint32_t omx_panel_view_gesture_count(const omx_panel_view_t *view);
bool omx_panel_view_gesture(const omx_panel_view_t *view, uint32_t at, omx_panel_gesture_t *out, omx_panel_change_t *changes, size_t cap,
                            size_t *nchanges);
/** A control's current reading: the fraction and the value in its own unit. */
bool omx_panel_view_reading(const omx_panel_view_t *view, uint32_t index, double *fraction, double *value);
/** Where control `index` takes a press, in logical px (a fader or a bar: its track, a bar's column; any other: its cell), and the
 * pixels a drag over its whole travel covers. False for a hidden control or one with no surface set. */
bool omx_panel_view_target_rect(const omx_panel_view_t *view, uint32_t index, double rect[4], double *travel_px);

#ifdef __cplusplus
}
#endif

#endif
