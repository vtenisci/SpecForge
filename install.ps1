#!/usr/bin/env pwsh
# Copyright (c) 2026 Microsoft Corporation. All rights reserved.
# SPDX-License-Identifier: MIT
#Requires -Version 7.4

<#
.SYNOPSIS
    Installs or upgrades SpecForge for the current user.
.DESCRIPTION
    Installs SpecForge for GitHub Copilot, Claude Code or both. Lite installs the four
    agents for guided mode. Full also installs the runner and the specforge command
    for automated mode. Run the script again
    from a newer checkout to upgrade. Existing agent files that differ are backed up.
.PARAMETER Tool
    Copilot, Claude or Both.
.PARAMETER Edition
    Lite or Full.
.PARAMETER InstallRoot
    Destination for the runner in the Full edition.
.PARAMETER AddToPath
    Adds the specforge command to the user PATH on Windows.
.EXAMPLE
    ./install.ps1 -Tool Copilot -Edition Lite
.EXAMPLE
    ./install.ps1 -Tool Claude -Edition Full -AddToPath
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, HelpMessage = 'Copilot, Claude or Both')]
    [ValidateSet('Copilot', 'Claude', 'Both')]
    [string]$Tool,

    [Parameter(Mandatory = $false)]
    [ValidateSet('Lite', 'Full')]
    [string]$Edition = 'Full',

    [Parameter(Mandatory = $false)]
    [ValidateNotNullOrEmpty()]
    [string]$InstallRoot = (Join-Path $HOME '.specforge'),

    [Parameter(Mandatory = $false)]
    [switch]$AddToPath
)

$ErrorActionPreference = 'Stop'

$ToolInfo = @{
    Copilot = @{
        Command = 'copilot'
        Name    = 'GitHub Copilot CLI'
        Source  = '.github/agents'
        Folder  = $env:COPILOT_HOME ? $env:COPILOT_HOME : (Join-Path $HOME '.copilot')
        Missing = 'Automated mode needs it. Guided mode also works in VS Code.'
        Next    = 'in your project, select spec-prd-writer in VS Code chat, or run: copilot --agent spec-prd-writer'
    }
    Claude  = @{
        Command = 'claude'
        Name    = 'Claude Code'
        Source  = '.claude/agents'
        Folder  = $env:CLAUDE_CONFIG_DIR ? $env:CLAUDE_CONFIG_DIR : (Join-Path $HOME '.claude')
        Missing = 'Install it and sign in before using SpecForge.'
        Next    = 'in your project folder, run: claude --agent spec-prd-writer'
    }
}

#region Functions

function Copy-AgentFile {
    <#
    .SYNOPSIS
        Copies the agents and backs up any existing file with different content.
    #>
    [CmdletBinding()]
    [OutputType([void])]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Source,

        [Parameter(Mandatory = $true)]
        [string]$Destination
    )

    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    $Stamp = Get-Date -Format 'yyyyMMddHHmmssfff'
    foreach ($Agent in Get-ChildItem (Join-Path $PSScriptRoot $Source) -Filter 'spec-*.md') {
        $Target = Join-Path $Destination $Agent.Name
        if ((Test-Path -LiteralPath $Target) -and
            (Get-FileHash -LiteralPath $Target).Hash -ne (Get-FileHash -LiteralPath $Agent.FullName).Hash) {
            Copy-Item -LiteralPath $Target -Destination "$Target.$Stamp.bak"
            Write-Host "⚠️  Backed up $Target.$Stamp.bak" -ForegroundColor Yellow
        }
        Copy-Item -LiteralPath $Agent.FullName -Destination $Target -Force
    }
}

function Assert-RunnerPrerequisite {
    <#
    .SYNOPSIS
        Stops the Full installation if Git or a compatible Node.js is missing.
    #>
    [CmdletBinding()]
    [OutputType([void])]
    param()

    foreach ($Command in 'git', 'node') {
        if (-not (Get-Command $Command -ErrorAction SilentlyContinue)) {
            throw "The Full edition needs $Command. Install it, or use -Edition Lite."
        }
    }
    node --disable-warning=ExperimentalWarning -e "require('node:sqlite')" 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw "Node.js $(node --version) is not compatible. Install version 24, or use -Edition Lite."
    }
}

function Install-Runner {
    <#
    .SYNOPSIS
        Copies the runner, its matching agents and docs, and creates the specforge command.
    .OUTPUTS
        [string] The folder containing the specforge command.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Root,

        [Parameter(Mandatory = $true)]
        [string]$Tool
    )

    if ([IO.Path]::GetFullPath($Root).TrimEnd('\', '/') -eq $PSScriptRoot.TrimEnd('\', '/')) {
        throw 'Choose an InstallRoot outside the SpecForge checkout.'
    }
    $Bin = Join-Path $Root 'bin'
    New-Item -ItemType Directory -Path $Bin -Force | Out-Null
    foreach ($Folder in 'runner', 'docs', '.github/agents', '.claude/agents') {
        New-Item -ItemType Directory -Path (Join-Path $Root $Folder) -Force | Out-Null
        Copy-Item (Join-Path $PSScriptRoot $Folder '*') (Join-Path $Root $Folder) -Force
    }
    Copy-Item (Join-Path $PSScriptRoot 'README.md') $Root -Force
    @{ tool = $Tool.ToLowerInvariant() } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Root 'config.json')
    if ($IsWindows) {
        Set-Content -LiteralPath (Join-Path $Bin 'specforge.cmd') -Encoding ascii -Value @(
            '@node --disable-warning=ExperimentalWarning "%~dp0..\runner\cli.mjs" %*'
        )
    }
    else {
        $Launcher = Join-Path $Bin 'specforge'
        Set-Content -LiteralPath $Launcher -Value @(
            '#!/bin/sh'
            'exec node --disable-warning=ExperimentalWarning "$(dirname "$0")/../runner/cli.mjs" "$@"'
        )
        chmod +x $Launcher
    }
    return $Bin
}

function Add-UserPath {
    <#
    .SYNOPSIS
        Appends a folder to the Windows user PATH without expanding existing variables.
    #>
    [CmdletBinding()]
    [OutputType([void])]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Folder,

        [Parameter(Mandatory = $false)]
        [string]$RegistryKey = 'Environment'
    )

    $Key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($RegistryKey)
    try {
        $Current = [string]$Key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
        if (($Current -split ';').TrimEnd('\') -contains $Folder.TrimEnd('\')) { return }
        $Updated = (@($Current.TrimEnd(';'), $Folder) | Where-Object { $_ }) -join ';'
        $Key.SetValue('Path', $Updated, 'ExpandString')
    }
    finally {
        $Key.Dispose()
    }
    # Clearing an unused variable makes .NET notify running applications of the change.
    [Environment]::SetEnvironmentVariable('SPECFORGE_PATH_REFRESH', $null, 'User')
}

#endregion Functions

#region Main Execution

if ($MyInvocation.InvocationName -ne '.') {
    try {
        if ($Edition -eq 'Full') { Assert-RunnerPrerequisite }
        if ($Edition -eq 'Full') { $Bin = Install-Runner -Root $InstallRoot -Tool $Tool }
        $Selected = $Tool -eq 'Both' ? @('Copilot', 'Claude') : @($Tool)
        foreach ($Info in $Selected.ForEach({ $ToolInfo[$_] })) {
            if (-not (Get-Command $Info.Command -ErrorAction SilentlyContinue)) {
                Write-Host "⚠️  $($Info.Name) was not found. $($Info.Missing)" -ForegroundColor Yellow
            }
            $Destination = Join-Path $Info.Folder 'agents'
            Copy-AgentFile -Source $Info.Source -Destination $Destination
            Write-Host "✅ Installed the agents for $($Info.Name) in $Destination" -ForegroundColor Green
            if ($Edition -eq 'Lite') { Write-Host "Next, $($Info.Next)" }
        }
        if ($Edition -eq 'Full') {
            Write-Host "✅ Installed the specforge command in $Bin" -ForegroundColor Green
            if ($AddToPath -and $IsWindows) {
                Add-UserPath -Folder $Bin
                Write-Host 'Open a new terminal, then run: specforge help'
            }
            else {
                Write-Host "Add $Bin to your PATH to use the specforge command."
            }
        }
        exit 0
    }
    catch {
        Write-Error -ErrorAction Continue "SpecForge installation failed: $($_.Exception.Message)"
        exit 1
    }
}

#endregion Main Execution
