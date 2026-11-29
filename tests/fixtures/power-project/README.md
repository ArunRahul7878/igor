This is a small project for trying the IGOR pin-sync hook: an ultrasonic distance plan in `hardware/igor-plan.json` and the sketch that goes with it in `firmware/main.ino`.
To test the hook, change one number, for example `U1_TRIG_PIN = 18` to `= 4`, and save the sketch.
The hook should call `pin_sync_check`, report one blocker naming `U1.Trig` (sketch says 4, plan says 18), and stop work on the file until you acknowledge or override it.
