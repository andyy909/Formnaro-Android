package de.formnaro.mini;

import android.graphics.RectF;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import java.util.function.Consumer;
import java.util.function.Predicate;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Keeps finger contacts on the CAD canvas out of the WebView's pen stream. */
final class TabletSketchTouch {
    interface PenDrag {
        void motion(int action, float x, float y);
    }

    private enum FingerMode { AUTO, ON, OFF }

    // Android can send HOVER_EXIT immediately before the stylus touches down.
    private static final long PEN_EXIT_DELAY_MS = 180;
    private static final long PEN_CLICK_MAX_MS = 350;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Consumer<Boolean> proximityChanged;
    private final Runnable penClick;
    private final PenDrag penDrag;
    private final Runnable releasePen = () -> setPenNearby(false);
    private RectF surface;
    private FingerMode mode = FingerMode.OFF;
    private boolean penNearby;
    private boolean hovering;
    private boolean penTouching;
    private boolean canvasStream;
    private boolean filtering;
    private boolean cancelCanvasTouch;
    private int penId = -1;
    private long penDownTime;
    private long buttonPressedAt = -1;
    private boolean suppressClickUntilRelease;
    private boolean draggingWithButton;

    TabletSketchTouch(Consumer<Boolean> proximityChanged, Runnable penClick, PenDrag penDrag) {
        this.proximityChanged = proximityChanged;
        this.penClick = penClick;
        this.penDrag = penDrag;
    }

    boolean isPenNearby() {
        return penNearby;
    }

    void configure(JSONObject args) throws JSONException {
        if (args == null || args.isNull("bounds")) {
            surface = null;
            disarmButtonClick();
            return;
        }
        JSONArray bounds = args.getJSONArray("bounds");
        if (bounds.length() != 4) throw new JSONException("Invalid sketch bounds");
        float[] edges = new float[4];
        for (int i = 0; i < edges.length; i++) {
            double value = bounds.getDouble(i);
            if (!Double.isFinite(value) || value < 0 || value > 1) throw new JSONException("Invalid sketch bounds");
            edges[i] = (float) value;
        }
        mode = switch (args.optString("mode", "off")) {
            case "auto" -> FingerMode.AUTO;
            case "on" -> FingerMode.ON;
            case "off" -> FingerMode.OFF;
            default -> throw new JSONException("Invalid finger drawing mode");
        };
        surface = new RectF(edges[0], edges[1], edges[2], edges[3]);
        if (canvasStream && blocksFinger()) cancelCanvasTouch = true;
    }

    boolean dispatchHover(MotionEvent event, float x, float y, int width, int height, Predicate<MotionEvent> forward) {
        hover(event, x, y, width, height);
        if (surface == null || event.getToolType(0) != MotionEvent.TOOL_TYPE_STYLUS) return forward.test(event);

        int action = event.getActionMasked();
        if ((action == MotionEvent.ACTION_BUTTON_PRESS || action == MotionEvent.ACTION_BUTTON_RELEASE)
                && event.getActionButton() == MotionEvent.BUTTON_STYLUS_PRIMARY) return true;
        if (!barrelPressed(event, 0)) return forward.test(event);
        // Keep the WebView's hover pointer inactive until the stylus actually touches down.
        return forwardSinglePen(event, 0, action, event.getDownTime(), event.getMetaState(), forward);
    }

    private void hover(MotionEvent event, float x, float y, int width, int height) {
        if (event.getPointerCount() == 0 || !isPen(event.getToolType(0))) return;
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE -> {
                hovering = true;
                updateProximity();
            }
            case MotionEvent.ACTION_HOVER_EXIT -> {
                hovering = false;
                updateProximity();
                return;
            }
            case MotionEvent.ACTION_BUTTON_PRESS, MotionEvent.ACTION_BUTTON_RELEASE -> { }
            default -> { return; }
        }

        if (penTouching || event.getToolType(0) != MotionEvent.TOOL_TYPE_STYLUS) return;
        boolean overCanvas = insideCanvas(x, y, width, height);
        boolean pressed = barrelPressed(event, 0);
        if (pressed) {
            if (!overCanvas || event.getActionMasked() == MotionEvent.ACTION_HOVER_ENTER) {
                suppressClickUntilRelease = true;
            }
            if (!overCanvas) buttonPressedAt = -1;
            else if (buttonPressedAt < 0) buttonPressedAt = event.getEventTime();
            return;
        }

        boolean shortClick = overCanvas && !suppressClickUntilRelease && buttonPressedAt >= 0
            && event.getEventTime() - buttonPressedAt <= PEN_CLICK_MAX_MS;
        buttonPressedAt = -1;
        suppressClickUntilRelease = false;
        if (shortClick) penClick.run();
    }

    void clearProximity() {
        handler.removeCallbacks(releasePen);
        hovering = false;
        penTouching = false;
        if (draggingWithButton) {
            draggingWithButton = false;
            penDrag.motion(MotionEvent.ACTION_CANCEL, 0, 0);
        }
        disarmButtonClick();
        setPenNearby(false);
    }

    private void updatePenContact(MotionEvent event, int action) {
        if (action == MotionEvent.ACTION_CANCEL && penTouching) {
            penTouching = false;
            updateProximity();
        } else if (isPen(event.getToolType(event.getActionIndex()))) {
            switch (action) {
                case MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                    hovering = false;
                    penTouching = true;
                    buttonPressedAt = -1;
                }
                case MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP -> penTouching = false;
                default -> { return; }
            }
            updateProximity();
        }
    }

    private void updateProximity() {
        handler.removeCallbacks(releasePen);
        if (hovering || penTouching) setPenNearby(true);
        else if (penNearby) handler.postDelayed(releasePen, PEN_EXIT_DELAY_MS);
    }

    private void setPenNearby(boolean nearby) {
        if (penNearby == nearby) return;
        penNearby = nearby;
        if (!nearby) disarmButtonClick();
        if (canvasStream && blocksFinger()) cancelCanvasTouch = true;
        proximityChanged.accept(nearby);
    }

    private void disarmButtonClick() {
        if (buttonPressedAt >= 0) suppressClickUntilRelease = true;
        buttonPressedAt = -1;
    }

    private boolean insideCanvas(float x, float y, int width, int height) {
        return surface != null && width > 0 && height > 0 && surface.contains(x / width, y / height);
    }

    private boolean blocksFinger() {
        return surface != null && (mode == FingerMode.OFF || (mode == FingerMode.AUTO && penNearby));
    }

    boolean dispatch(MotionEvent event, int width, int height, Predicate<MotionEvent> forward) {
        int action = event.getActionMasked();
        int index = event.getActionIndex();
        boolean startsButtonDrag = (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN)
            && event.getToolType(index) == MotionEvent.TOOL_TYPE_STYLUS
            && (barrelPressed(event, index) || buttonPressedAt >= 0);
        if (startsButtonDrag) suppressClickUntilRelease = true;
        updatePenContact(event, action);
        if (action == MotionEvent.ACTION_DOWN) {
            draggingWithButton = false;
            penId = -1;
            cancelCanvasTouch = false;
            canvasStream = event.getToolType(0) != MotionEvent.TOOL_TYPE_MOUSE
                && insideCanvas(event.getX(), event.getY(), width, height);
            filtering = canvasStream && (blocksFinger() || startsButtonDrag);
        } else if (canvasStream && !filtering && (cancelCanvasTouch || startsButtonDrag)) {
            MotionEvent cancel = MotionEvent.obtain(event);
            try {
                cancel.setAction(MotionEvent.ACTION_CANCEL);
                forward.test(cancel);
            } finally {
                cancel.recycle();
            }
            filtering = true;
        }

        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            canvasStream = false;
            cancelCanvasTouch = false;
        }
        if (!filtering) return forward.test(event);

        if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) {
            if (penId < 0 && isPen(event.getToolType(index))) {
                penId = event.getPointerId(index);
                penDownTime = event.getEventTime();
                forwardPen(event, index, MotionEvent.ACTION_DOWN, startsButtonDrag, forward);
            }
            return true;
        }
        boolean endsPen = (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_POINTER_UP)
            && event.getPointerId(index) == penId;
        if (endsPen || action == MotionEvent.ACTION_CANCEL) {
            int pen = event.findPointerIndex(penId);
            if (pen >= 0) {
                boolean canceled = action == MotionEvent.ACTION_CANCEL || (event.getFlags() & MotionEvent.FLAG_CANCELED) != 0;
                forwardPen(event, pen, canceled ? MotionEvent.ACTION_CANCEL : MotionEvent.ACTION_UP, false, forward);
            }
            penId = -1;
        } else if (action == MotionEvent.ACTION_MOVE && penId >= 0) {
            int pen = event.findPointerIndex(penId);
            if (pen >= 0) forwardPen(event, pen, MotionEvent.ACTION_MOVE, false, forward);
        }
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) filtering = false;
        return true;
    }

    private static boolean isPen(int tool) {
        return tool == MotionEvent.TOOL_TYPE_STYLUS || tool == MotionEvent.TOOL_TYPE_ERASER;
    }

    private static boolean barrelPressed(MotionEvent event, int index) {
        return event.getToolType(index) == MotionEvent.TOOL_TYPE_STYLUS
            && (event.getButtonState() & MotionEvent.BUTTON_STYLUS_PRIMARY) != 0;
    }

    private void forwardPen(MotionEvent event, int index, int action, boolean buttonDrag, Predicate<MotionEvent> forward) {
        // A pressed barrel button makes Chromium treat hovering as an active pointer.
        // Deliver this gesture to the sketch explicitly with the native contact boundaries.
        if (buttonDrag) draggingWithButton = true;
        if (draggingWithButton) {
            if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) draggingWithButton = false;
            penDrag.motion(action, event.getX(index), event.getY(index));
            return;
        }
        if (!barrelPressed(event, index) && event.getPointerCount() == 1
                && event.getDownTime() == penDownTime && event.getAction() == action) {
            forward.test(event);
            return;
        }
        forwardSinglePen(event, index, action, penDownTime, event.getMetaState(), forward);
    }

    private static boolean forwardSinglePen(MotionEvent event, int index, int action, long downTime,
            int meta, Predicate<MotionEvent> forward) {
        MotionEvent.PointerProperties pointer = new MotionEvent.PointerProperties();
        MotionEvent.PointerCoords coords = new MotionEvent.PointerCoords();
        event.getPointerProperties(index, pointer);
        event.getPointerCoords(index, coords);
        MotionEvent penEvent = MotionEvent.obtain(downTime, event.getEventTime(), action, 1,
            new MotionEvent.PointerProperties[]{pointer}, new MotionEvent.PointerCoords[]{coords},
            meta, event.getButtonState() & ~MotionEvent.BUTTON_STYLUS_PRIMARY, event.getXPrecision(), event.getYPrecision(),
            event.getDeviceId(), event.getEdgeFlags(), event.getSource(), event.getFlags());
        try {
            return forward.test(penEvent);
        } finally {
            penEvent.recycle();
        }
    }
}
