import java.io.IOException;
import java.nio.file.*;
import java.util.*;
import java.util.jar.*;
import javax.tools.*;

/** Trusted compiler driver. Never load learner classes or annotation processors. */
public final class Compile {
    public static void main(String[] args) {
        try {
            compile(args);
        } catch (Throwable failure) {
            failure.printStackTrace();
            System.exit(125);
        }
    }

    private static void compile(String[] args) throws IOException {
        Path classes = Files.createDirectory(Path.of("/tmp/classes"));
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        try (var manager = compiler.getStandardFileManager(null, Locale.ROOT, null)) {
            var options = List.of("--release", "8", "-proc:none", "-encoding", "UTF-8",
                "-sourcepath", classes.toString(), "-classpath", classes.toString(),
                "-d", classes.toString(), "-Xmaxerrs", "20");
            var task = compiler.getTask(null, manager, diagnostic -> {
                var file = diagnostic.getSource();
                String kind = diagnostic.getKind().name().toLowerCase(Locale.ROOT);
                System.err.printf("%s:%d:%d: %s: %s%n", file == null ? "Main.java" : file.getName(),
                    diagnostic.getLineNumber(), diagnostic.getColumnNumber(), kind, diagnostic.getMessage(Locale.ROOT));
            }, options, null, manager.getJavaFileObjects(args));
            if (!task.call()) System.exit(2);
        }
        if (!Files.isRegularFile(classes.resolve("Main.class"))) {
            System.err.println("Main.java:1:1: error: Define class Main without a package declaration.");
            System.exit(2);
        }
        try (var files = Files.walk(classes);
             var jar = new JarOutputStream(Files.newOutputStream(Path.of("/out/main")))) {
            for (var path : files.filter(Files::isRegularFile).sorted().toList()) {
                var entry = new JarEntry(classes.relativize(path).toString());
                entry.setTime(0);
                jar.putNextEntry(entry);
                Files.copy(path, jar);
                jar.closeEntry();
            }
        }
        // Validate the archive in the compiler jail before the host caches it.
        try (var jar = new JarFile("/out/main")) {
            if (jar.getEntry("Main.class") == null) throw new IOException("Missing Main.class");
            for (var entry : jar.stream().toList()) {
                if (!entry.getName().endsWith(".class")) throw new IOException("Unexpected entry");
                try (var in = new java.io.DataInputStream(jar.getInputStream(entry))) {
                    if (in.readInt() != 0xcafebabe || in.readInt() != 52)
                        throw new IOException("Expected Java 8 bytecode");
                }
            }
        }
    }
}
