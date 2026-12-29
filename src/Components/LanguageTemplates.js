// Standard code templates for each programming language
// Users write their solution logic inside these templates

export const LANGUAGE_TEMPLATES = {
  // Java (language_id: 62)
  62: `public class Main {
    public static void main(String[] args) {
        // Your code goes here
        
    }
}`,

  // Python (language_id: 71)
  71: `# Your code goes here

`,

  // C (language_id: 50)
  50: `#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main() {
    // Your code goes here
    
    return 0;
}`,

  // C++ (language_id: 54)
  54: `#include <iostream>
#include <vector>
#include <string>
using namespace std;

int main() {
    // Your code goes here
    
    return 0;
}`,

  // JavaScript (Node.js) (language_id: 63)
  63: `// Your code goes here

`,

  // TypeScript (language_id: 74)
  74: `// Your code goes here

`,

  // Go (language_id: 60)
  60: `package main

import "fmt"

func main() {
    // Your code goes here
    
}`,

  // PHP (language_id: 68)
  68: `<?php
// Your code goes here

?>`,

  // Ruby (language_id: 72)
  72: `# Your code goes here

`,

  // C# (language_id: 51)
  51: `using System;

class Program {
    static void Main(string[] args) {
        // Your code goes here
        
    }
}`,

  // Rust (language_id: 73)
  73: `fn main() {
    // Your code goes here
    
}`,

  // Kotlin (language_id: 78)
  78: `fun main() {
    // Your code goes here
    
}`,

  // Swift (language_id: 83)
  83: `import Foundation

// Your code goes here

`,

  // Scala (language_id: 81)
  81: `object Main {
    def main(args: Array[String]): Unit = {
        // Your code goes here
        
    }
}`,
};

// Helper function to get template for a language
export const getTemplate = (languageId) => {
  if (Object.prototype.hasOwnProperty.call(LANGUAGE_TEMPLATES, languageId)) {
    return LANGUAGE_TEMPLATES[languageId];
  }
  return "";
};

/**
 * Draft for this user/problem/language wins elsewhere.
 * Otherwise use the problem starter only for the language it belongs to,
 * then the default template for the selected language.
 */
export function chooseStarterCode(languageId, problemStarter, preferredLanguageId = 71) {
  const specific = typeof problemStarter === "string" ? problemStarter : "";
  if (Number(languageId) === Number(preferredLanguageId) && specific.trim()) {
    return specific;
  }
  return getTemplate(languageId) || "";
}

// Language names mapping
export const LANGUAGE_NAMES = {
  50: "C",
  51: "C#",
  54: "C++",
  60: "Go",
  62: "Java",
  63: "JavaScript",
  68: "PHP",
  71: "Python",
  72: "Ruby",
  73: "Rust",
  74: "TypeScript",
  78: "Kotlin",
  81: "Scala",
  83: "Swift",
};

export function languageIdFromFileName(fileName) {
  const ext = String(fileName || "").split(".").pop().toLowerCase();
  const match = Object.entries(FILE_EXTENSIONS).find(([, value]) => value === ext);
  return match ? Number(match[0]) : null;
}

// File extensions mapping
export const FILE_EXTENSIONS = {
  50: "c",
  51: "cs",
  54: "cpp",
  60: "go",
  62: "java",
  63: "js",
  68: "php",
  71: "py",
  72: "rb",
  73: "rs",
  74: "ts",
  78: "kt",
  81: "scala",
  83: "swift",
};

/**
 * Fallback only. The editor reads enabled languages from GET /api/languages.
 * Keep this aligned with LanguageCapabilityCatalog until that request succeeds.
 */
export const RELEASE_ENABLED_LANGUAGE_IDS = [71, 54, 50, 62, 63, 51, 74, 60, 68, 72, 73, 78, 81, 83];

export const SUPPORTED_LANGUAGES = RELEASE_ENABLED_LANGUAGE_IDS.map((id) => ({
  id,
  name: LANGUAGE_NAMES[id],
}));


