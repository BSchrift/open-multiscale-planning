/// How a run of the app was last seen, as telemetry's app.last_session.state names it (DiagnosticsPlugin). iOS also starts
/// the app in the background, to refresh the widgets, and that run may end without anyone opening it.
public enum RunState: String {
    case active, background, terminated

    public init(inBackground: Bool) {
        self = inBackground ? .background : .active
    }
}
