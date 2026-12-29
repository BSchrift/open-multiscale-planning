// swift-tools-version: 5.9
// The iPhone app's SQLite: the public-domain amalgamation from sqlite.org, unchanged. patch-plugin.mjs has
// @capacitor-community/sqlite build with it in place of SQLCipher. To update it, see "The iPhone's SQLite" in
// docs/releasing.md.
import PackageDescription

let package = Package(
    name: "CSQLite",
    platforms: [.iOS(.v15)],
    products: [.library(name: "CSQLite", targets: ["CSQLite"])],
    targets: [
        .target(
            name: "CSQLite",
            // SQLite calls stat and statfs, so it declares why, as ios-project.test.ts has the app do for its own code.
            resources: [.copy("PrivacyInfo.xcprivacy")],
            // The options that differ from SQLite's defaults in SQLCipher.swift 4.20.0, which made the databases on
            // people's phones, less its encryption and loadable extensions. Query plans need STAT4's statistics.
            cSettings: [
                .define("NDEBUG"),
                .define("SQLITE_DEFAULT_JOURNAL_SIZE_LIMIT", to: "1048576"),
                .define("SQLITE_DEFAULT_WAL_SYNCHRONOUS", to: "1"),
                .define("SQLITE_ENABLE_COLUMN_METADATA"),
                .define("SQLITE_ENABLE_DBSTAT_VTAB"),
                .define("SQLITE_ENABLE_EXPLAIN_COMMENTS"),
                .define("SQLITE_ENABLE_FTS3"),
                .define("SQLITE_ENABLE_FTS3_PARENTHESIS"),
                .define("SQLITE_ENABLE_FTS4"),
                .define("SQLITE_ENABLE_FTS5"),
                .define("SQLITE_ENABLE_MEMORY_MANAGEMENT"),
                .define("SQLITE_ENABLE_PREUPDATE_HOOK"),
                .define("SQLITE_ENABLE_RTREE"),
                .define("SQLITE_ENABLE_SESSION"),
                .define("SQLITE_ENABLE_SNAPSHOT"),
                .define("SQLITE_ENABLE_STAT4"),
                .define("SQLITE_ENABLE_UNLOCK_NOTIFY"),
                .define("SQLITE_MAX_VARIABLE_NUMBER", to: "99999"),
                .define("SQLITE_SOUNDEX"),
                .define("SQLITE_TEMP_STORE", to: "2"),
                .define("SQLITE_THREADSAFE", to: "1"),
                .define("SQLITE_USE_URI"),
            ])
    ]
)
