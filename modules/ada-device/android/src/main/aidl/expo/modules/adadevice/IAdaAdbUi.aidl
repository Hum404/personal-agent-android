package expo.modules.adadevice;

// Only foreground UI goals cross this binder. The service owns snapshot IDs and coordinate resolution.
interface IAdaAdbUi {
    void destroy() = 16777114;
    String start(String packageName, String mode, String target) = 1;
    String observe(String sessionId) = 2;
    boolean apply(String sessionId, String revision, String operation, String controlId, String direction) = 3;
    boolean finish(String sessionId) = 4;
    void stop(String sessionId) = 5;
}
